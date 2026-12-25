/**
 * The indexer's saved cache and the schema shared by index, docs and links,
 * over the stand-in for vscode.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    CURRENT_INDEX_CACHE_VERSION, describeIndexProblem, describeSchemaMismatch, schemaFileFingerprint, schemaFingerprint,
} from '../indexCacheUtils';
import {
    resolveMcpServerDatasetArgs, resolveMcpServerDefinitionVersion, resolveMcpServerSchemaArgs,
} from '../mcpServerDefinition';
import { installVscodeStub, warnings } from './vscodeStub';

const root = path.join(__dirname, '..', '..');
const shippedPath = path.join(root, 'resources', 'schema', 'swatplus-generated-schema.json');

suite('Index cache and schema selection', () => {
    let restore: () => void;
    let dir: string;
    let indexPath: string;
    let Indexer: any;
    let Model: any;
    let enriched: any;
    let context: any;

    setup(() => {
        restore = installVscodeStub();
        Indexer = require('../indexer').SwatIndexer;
        Model = require('../datasetEngine').SwatIndexerDatasetModel;
        enriched = require('../enrichedSchema');
        const state = new Map<string, unknown>();
        context = { extensionPath: root, subscriptions: [], workspaceState: {
            get: (key: string) => state.get(key),
            update: async (key: string, value: unknown) => { state.set(key, value); },
        } };
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swatplus-cache-'));
        fs.writeFileSync(path.join(dir, 'file.cio'), 'private fixture\n');
        indexPath = path.join(dir, 'index.json');
        warnings.length = 0;
    });

    teardown(() => {
        enriched.setSharedEnrichedSchema(undefined);
        restore();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const names = ['HYD1', 'hyd1', 'hyd1', 'unused'];
    const write = (version: number | undefined, extra: object = {}) => fs.writeFileSync(indexPath, JSON.stringify({
        ...(version === undefined ? {} : { version }), createdAt: new Date().toISOString(),
        fkReferences: [], fileTableMap: { 'sed_nut.cha': 'sed_nut_cha' }, fileCioData: {},
        tables: { sed_nut_cha: names.map((name, i) => ({
            file: path.join(dir, 'sed_nut.cha'), tableName: 'sed_nut_cha', lineNumber: i + 3, pkValue: name, values: { name },
        })) },
        ...extra,
    }));
    const lines = (indexer: any) => {
        const model = new Model(indexer);
        return [...model.getRepeatedRows('sed_nut_cha'), ...model.getRows('sed_nut_cha')]
            .map((r: any) => `${r.line}:${r.pk}`).sort();
    };

    test('a save and load keeps every repeated row, in file order', async () => {
        write(CURRENT_INDEX_CACHE_VERSION);
        const first = new Indexer(context);
        assert.strictEqual(await first.loadIndexFromCache(dir), true);
        first.saveIndexCache(dir);
        const saved = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
        assert.strictEqual(saved.version, 3);
        assert.deepStrictEqual(saved.tables.sed_nut_cha.map((r: any) => r.lineNumber), [3, 4, 5, 6]);
        const second = new Indexer(context);
        assert.strictEqual(await second.loadIndexFromCache(dir), true);
        assert.deepStrictEqual(lines(second), ['3:HYD1', '4:hyd1', '5:hyd1', '6:unused']);
        assert.strictEqual(second.resolveFKTarget('sed_nut_cha', 'HYD1').lineNumber, 3);
        assert.strictEqual(second.resolveFKTarget('sed_nut_cha', 'hyd1').lineNumber, 4);
    });

    test('a version 2 cache is refused, and leaves no rows of the last dataset', async () => {
        write(CURRENT_INDEX_CACHE_VERSION);
        const indexer = new Indexer(context);
        await indexer.loadIndexFromCache(dir);
        write(2);
        assert.strictEqual(await indexer.loadIndexFromCache(dir), false);
        assert.strictEqual(indexer.isIndexBuilt(), false);
        assert.match(warnings.join(), /out of date/);
        assert.deepStrictEqual(resolveMcpServerDatasetArgs(dir, shippedPath), ['--dataset', dir]);
    });

    test('an index named by hand: unversioned is fine, an old cache is not', () => {
        assert.strictEqual(describeIndexProblem({ tables: {} }), undefined);
        assert.strictEqual(describeIndexProblem({ tables: {}, version: CURRENT_INDEX_CACHE_VERSION }), undefined);
        assert.match(describeIndexProblem({ tables: {}, version: 2 })!, /version 2 .* lack rows with a repeated name/);
        assert.match(describeIndexProblem([])!, /no tables/);
    });

    test('docs and links follow the picked schema, and back', () => {
        const provider = new enriched.EnrichedSchemaProvider(context);
        enriched.setSharedEnrichedSchema(provider);
        const indexer = new Indexer(context);
        const custom = JSON.parse(fs.readFileSync(shippedPath, 'utf-8'));
        custom.generated_from.swatplus = { describe: 'custom', commit: '0123456789abcdef' };
        delete custom.input_links.files['channel-lte.cha'];
        const customPath = path.join(dir, 'mine.json');
        fs.writeFileSync(customPath, JSON.stringify(custom));
        const seen = () => [provider.linksIndex.revision(), provider.linksIndex.from('channel-lte.cha').length > 0];

        assert.deepStrictEqual(seen(), ['SWAT+ 62.0.0 (de210d64db)', true]);
        indexer.setSchemaPath(customPath);
        assert.deepStrictEqual(seen(), ['SWAT+ custom (0123456789)', false]);
        indexer.setSchemaPath(path.join(path.dirname(shippedPath), 'swatplus-editor-schema.json'));
        assert.deepStrictEqual(seen(), ['an unstated SWAT+ revision', false]);
        assert.strictEqual(provider.getColumnDoc('hru-data.hru', 'lu_mgt'), undefined);
        assert.match(provider.gaps, /no column documentation and no Fortran comparisons/);
        indexer.setSchemaPath(null);
        assert.deepStrictEqual(seen(), ['SWAT+ 62.0.0 (de210d64db)', true]);
        assert.ok(provider.getColumnDoc('hru-data.hru', 'lu_mgt'));
    });

    const shipped = () => JSON.parse(fs.readFileSync(shippedPath, 'utf-8'));
    /** Another SWAT+ revision, with one column renamed. */
    const revised = () => {
        const schema = shipped();
        schema.generated_from.swatplus.commit = 'abcdef0123';
        schema.tables['channel-lte.cha'].columns.find((c: any) => c.name === 'cha_hyd').name = 'newcol';
        return schema;
    };
    const save = (name: string, schema: object) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, JSON.stringify(schema));
        return file;
    };
    /** The rows' file, no newer than the cache. */
    const unchangedInput = () => {
        fs.writeFileSync(path.join(dir, 'sed_nut.cha'), '');
        fs.utimesSync(path.join(dir, 'sed_nut.cha'), 1, 1);
    };

    test('a schema is known by its content, not its path, key order or header folder', () => {
        const schema = shipped();
        const moved = Object.fromEntries(Object.entries(schema).reverse()) as any;
        moved.generated_from = { ...schema.generated_from, header_references: ['copy_of_Osu'] };
        assert.strictEqual(schemaFileFingerprint(save('moved.json', moved)), schemaFileFingerprint(shippedPath));
        assert.notStrictEqual(schemaFingerprint(revised()), schemaFingerprint(schema));
        const reordered = shipped();
        reordered.tables['channel-lte.cha'].columns.reverse();
        assert.notStrictEqual(schemaFingerprint(reordered), schemaFingerprint(schema));
        assert.strictEqual(schemaFileFingerprint(path.join(dir, 'gone.json')), undefined);
    });

    test('an index is stale once the automatic schema changes, on load and in memory', async () => {
        unchangedInput();
        write(CURRENT_INDEX_CACHE_VERSION, { schema: schemaFileFingerprint(shippedPath) });
        const generated = save('generated.json', shipped());
        const indexer = new Indexer(context);
        indexer.setGeneratedSchemaPath(generated);
        assert.strictEqual(await indexer.loadIndexFromCache(dir), true);
        assert.strictEqual(indexer.isIndexStale(), false);
        assert.deepStrictEqual(resolveMcpServerDatasetArgs(dir, indexer.getSchemaPath()), ['--index', indexPath]);

        // Rebuilt in place, as a source edit does.
        save('generated.json', revised());
        indexer.setGeneratedSchemaPath(generated);
        assert.strictEqual(indexer.isIndexStale(), true);
        assert.deepStrictEqual(indexer.getStaleFiles(), ['the schema']);
        assert.deepStrictEqual(resolveMcpServerDatasetArgs(dir, indexer.getSchemaPath()), ['--dataset', dir]);

        warnings.length = 0;
        const second = new Indexer(context);
        second.setGeneratedSchemaPath(generated);
        assert.strictEqual(await second.loadIndexFromCache(dir), true);
        assert.strictEqual(second.isIndexStale(), true);
        assert.match(warnings.join(), /another schema/);
        // Saving it again must not make it pass for the new schema's.
        second.saveIndexCache(dir);
        assert.strictEqual(JSON.parse(fs.readFileSync(indexPath, 'utf-8')).schema, schemaFileFingerprint(shippedPath));

        save('generated.json', shipped());
        second.setGeneratedSchemaPath(generated);
        assert.strictEqual(second.isIndexStale(), false);
    });

    test('a picked copy of the same schema is no change; another one is', async () => {
        unchangedInput();
        write(CURRENT_INDEX_CACHE_VERSION, { schema: schemaFileFingerprint(shippedPath) });
        const indexer = new Indexer(context);
        await indexer.loadIndexFromCache(dir);
        indexer.setSchemaPath(save('mine.json', shipped()));
        assert.strictEqual(indexer.isIndexStale(), false);
        indexer.setSchemaPath(save('other.json', revised()));
        assert.strictEqual(indexer.isIndexStale(), true);
    });

    test('a cache that does not name its schema loads as stale, and stays so when saved', async () => {
        unchangedInput();
        for (const extra of [{}, { schema: 'automatic' }]) {
            write(CURRENT_INDEX_CACHE_VERSION, extra);
            warnings.length = 0;
            const indexer = new Indexer(context);
            assert.strictEqual(await indexer.loadIndexFromCache(dir), true);
            assert.strictEqual(indexer.isIndexStale(), true);
            assert.match(warnings.join(), /does not say which schema/);
            indexer.saveIndexCache(dir);
            assert.strictEqual(JSON.parse(fs.readFileSync(indexPath, 'utf-8')).schema, undefined);
        }
    });

    test('the dataset\'s own schema is built before its cache is judged, and only when needed', async () => {
        unchangedInput();
        const own = save('own.json', revised());
        write(CURRENT_INDEX_CACHE_VERSION, { schema: schemaFileFingerprint(own) });
        const indexer = new Indexer(context);
        const asked: string[] = [];
        indexer.setSchemaPreparer(async (txtInOut: string) => { asked.push(txtInOut); return own; });
        assert.strictEqual(await indexer.loadIndexFromCache(dir), true);
        assert.strictEqual(indexer.isIndexStale(), false);
        assert.strictEqual(await indexer.loadIndexFromCache(dir), true);
        assert.deepStrictEqual(asked, [dir]);

        // One try: a schema that still differs leaves the index stale.
        write(CURRENT_INDEX_CACHE_VERSION, { schema: schemaFileFingerprint(shippedPath) });
        assert.strictEqual(await indexer.loadIndexFromCache(dir), true);
        assert.strictEqual(indexer.isIndexStale(), true);
        assert.strictEqual(asked.length, 2);
    });

    test('a load overtaken while it waits for the schema changes nothing', async () => {
        write(CURRENT_INDEX_CACHE_VERSION, { schema: schemaFingerprint(revised()) });
        const indexer = new Indexer(context);
        let release: (value: undefined) => void = () => undefined;
        indexer.setSchemaPreparer(() => new Promise(resolve => { release = resolve; }));
        const waiting = indexer.loadIndexFromCache(dir);
        indexer.clearActiveIndex();
        release(undefined);
        assert.strictEqual(await waiting, false);
        assert.strictEqual(indexer.isIndexBuilt(), false);
        assert.strictEqual(indexer.getDatasetPath(), null);
    });

    test('an index named by hand must fit the schema when it says which it needs', () => {
        const now = schemaFingerprint(shipped());
        assert.strictEqual(describeSchemaMismatch({ tables: {} }, now), undefined);
        assert.strictEqual(describeSchemaMismatch({ tables: {}, version: 3, schema: 'automatic' }, now), undefined);
        assert.strictEqual(describeSchemaMismatch({ tables: {}, version: 3, schema: now }, now), undefined);
        assert.match(describeSchemaMismatch(
            { tables: {}, version: 3, schema: schemaFingerprint(revised()) }, now)!, /another schema/);
    });

    test('a decision table is found by its file name, indexed under a derived table name', async () => {
        const row = (file: string, table: string, name: string) => ({
            file: path.join(dir, file), tableName: table, lineNumber: 5, pkValue: name, values: { name } });
        write(CURRENT_INDEX_CACHE_VERSION, { tables: {
            res_rel_dtl: [row('res_rel.dtl', 'res_rel_dtl', 'weir')],
            my_rules_dtl: [row('My-Rules.dtl', 'my_rules_dtl', 'rule1')],
        } });
        const indexer = new Indexer(context);
        await indexer.loadIndexFromCache(dir);
        const model = new Model(indexer);
        for (const [file, table] of [['res_rel.dtl', 'res_rel_dtl'], ['My-Rules.dtl', 'my_rules_dtl']]) {
            assert.strictEqual(model.resolveEntityTable(file), table);
            assert.strictEqual(model.getTableForFile(file), table);
            assert.strictEqual(model.getFileName(table), file.toLowerCase());
        }
        assert.strictEqual(model.resolveEntityTable('other.dtl'), undefined);
    });

    test('the MCP server gets the schema by path, and a new version when it changes', () => {
        const file = path.join(dir, 'any-name.json');
        assert.deepStrictEqual(resolveMcpServerSchemaArgs(file), []);
        fs.writeFileSync(file, '{"tables":{}}');
        assert.deepStrictEqual(resolveMcpServerSchemaArgs(file), ['--schema', file]);
        const before = resolveMcpServerDefinitionVersion('1', dir, file);
        fs.writeFileSync(file, '{"tables":{"a":{}}}');
        assert.notStrictEqual(resolveMcpServerDefinitionVersion('1', dir, file), before);
    });
});
