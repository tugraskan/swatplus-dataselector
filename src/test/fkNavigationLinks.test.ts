/**
 * Go to Definition and hover over a stand-in for the vscode module, so the
 * editor-facing providers are covered without launching VS Code.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

import { Location, Position, installVscodeStub } from './vscodeStub';

const schemaDir = path.join(__dirname, '..', '..', 'resources', 'schema');
const schema = JSON.parse(fs.readFileSync(path.join(schemaDir, 'swatplus-generated-schema.json'), 'utf-8'));

type Row = { file: string; tableName: string; lineNumber: number; pkValue: string; values: { [c: string]: string } };

suite('FK navigation with Fortran comparisons', () => {

    let restore: () => void;
    let Definition: any;
    let HoverProvider: any;
    let enriched: any;
    let provider: any;

    suiteSetup(() => {
        restore = installVscodeStub();
        Definition = require('../fkDefinitionProvider').SwatFKDefinitionProvider;
        HoverProvider = require('../fkHoverProvider').SwatFKHoverProvider;
        enriched = require('../enrichedSchema');
        const { InputLinksIndex } = require('../inputLinksCore');

        provider = { linksIndex: new InputLinksIndex(schema), getColumnDoc: () => undefined };
        enriched.setSharedEnrichedSchema(provider);
    });

    suiteTeardown(() => {
        enriched.setSharedEnrichedSchema(undefined);
        restore();
    });

    const row = (file: string, tableName: string, lineNumber: number, name: string): Row =>
        ({ file: `/data/${file}`, tableName, lineNumber, pkValue: name, values: { name } });

    function indexer(rows: Row[]): any {
        const data = new Map<string, Map<string, Row>>();
        for (const item of rows) {
            data.set(item.tableName, (data.get(item.tableName) ?? new Map()).set(item.pkValue, item));
        }
        const find = (table: string, value: string) => {
            const own = rows.filter(r => r.tableName === table && r.pkValue.toLowerCase() === value.toLowerCase());
            return own.find(r => r.pkValue === value) ?? own[0];
        };
        return {
            isIndexBuilt: () => true,
            getSchema: () => schema,
            getDatasetPath: () => '/data',
            getTxtInOutPath: () => '/data',
            getIndexData: () => data,
            getRepeatedRows: () => [],
            findRow: find,
            resolveFKTarget: find,
            getFileNameForTable: (table: string) => table,
            getFilePurpose: () => undefined,
        };
    }

    const lines = ['title', 'id name cha_ini cha_hyd cha_sed cha_nut', '1 cha1 low hyd1 sed1 nut1'];
    const document = {
        fileName: '/data/channel-lte.cha',
        lineAt: (n: number) => ({ text: lines[n] }),
    };
    const at = (word: string, line = 2) => new Position(line, lines[line].indexOf(word) + 1);
    const go = async (rows: Row[], word: string) => {
        const found = await new Definition(indexer(rows)).provideDefinition(document, at(word), {});
        const list = found === undefined ? [] : Array.isArray(found) ? found : [found];
        return list.map((l: Location) => `${l.uri.fsPath}:${l.range.line + 1}`);
    };
    const hyd = row('hyd-sed-lte.cha', 'hyd_sed_lte_cha', 3, 'hyd1');
    const sedNut = row('sed_nut.cha', 'sed_nut_cha', 7, 'hyd1');

    test('both targets, the Editor one first', async () => {
        assert.deepStrictEqual(await go([hyd, sedNut], 'hyd1'),
            ['/data/hyd-sed-lte.cha:3', '/data/sed_nut.cha:7']);
    });

    test('one target still jumps straight to it', async () => {
        const found = await new Definition(indexer([hyd])).provideDefinition(document, at('hyd1'), {});
        assert.ok(found instanceof Location);
    });

    test('the Fortran target alone is offered when the Editor row is missing', async () => {
        assert.deepStrictEqual(await go([sedNut], 'hyd1'), ['/data/sed_nut.cha:7']);
    });

    test('an ordinary match is unchanged, and a missing target goes nowhere', async () => {
        const nut = row('nutrients.cha', 'nutrients_cha', 4, 'nut1');
        assert.deepStrictEqual(await go([nut, sedNut], 'nut1'), ['/data/nutrients.cha:4']);
        assert.deepStrictEqual(await go([], 'nut1'), []);
    });

    test('a name in another letter case is offered only when nothing matches exactly', async () => {
        const upper = row('sed_nut.cha', 'sed_nut_cha', 7, 'HYD1');
        assert.deepStrictEqual(await go([hyd, upper], 'hyd1'), ['/data/hyd-sed-lte.cha:3']);
        assert.deepStrictEqual(await go([upper], 'hyd1'), ['/data/sed_nut.cha:7']);
        assert.deepStrictEqual(await go([upper, sedNut], 'hyd1'), ['/data/sed_nut.cha:7']);
        const hover = new HoverProvider(indexer([upper]), provider);
        const value = (await hover.provideHover(document, at('hyd1'), {})).contents.value;
        assert.match(value, /sed_nut\.cha` .* no row `hyd1`; `HYD1` at line 7 differs in letter case/);
    });

    test('hover says when the Editor row is reached only by ignoring letter case', async () => {
        const hover = new HoverProvider(indexer([row('hyd-sed-lte.cha', 'hyd_sed_lte_cha', 3, 'HYD1')]), provider);
        const value = (await hover.provideHover(document, at('hyd1'), {})).contents.value;
        assert.match(value, /Reference found: `HYD1`/);
        assert.match(value, /This line says `hyd1`\. SWAT\+ compares names exactly/);
    });

    test('hover names every target, and claims no row on the header line', async () => {
        const hover = new HoverProvider(indexer([hyd, sedNut]), provider);
        const value = (await hover.provideHover(document, at('hyd1'), {})).contents.value;
        assert.match(value, /Reference found: `hyd1`/);
        assert.match(value, /sed_nut\.cha` — Editor: no link .*:282 · Dataset: row `hyd1` at line 7/);
        const header = (await hover.provideHover(document, at('cha_hyd', 1), {})).contents.value;
        assert.ok(!header.includes('Dataset:'));
    });
});
