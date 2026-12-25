import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CURRENT_INDEX_CACHE_VERSION, schemaFingerprint } from '../indexCacheUtils';
import { resolveMcpServerDatasetArgs, resolveMcpServerDefinitionVersion } from '../mcpServerDefinition';

suite('MCP Server Definition', () => {
    let tmpDir: string;
    let schemaPath: string;
    const schema = { tables: { 'a.b': { columns: [{ name: 'x' }] } } };

    setup(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swatplus-mcp-test-'));
        schemaPath = path.join(tmpDir, 'schema.json');
        fs.writeFileSync(schemaPath, JSON.stringify(schema));
    });

    teardown(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    suite('resolveMcpServerDatasetArgs', () => {
        test('no dataset selected -> no arguments (docs-only mode)', () => {
            assert.deepStrictEqual(resolveMcpServerDatasetArgs(undefined, schemaPath), []);
        });

        test('dataset with no index cache -> --dataset', () => {
            assert.deepStrictEqual(resolveMcpServerDatasetArgs(tmpDir, schemaPath), ['--dataset', tmpDir]);
        });

        test('dataset with a current, compatible index cache -> --index', () => {
            const indexPath = path.join(tmpDir, 'index.json');
            fs.writeFileSync(indexPath, JSON.stringify({
                version: CURRENT_INDEX_CACHE_VERSION, schema: schemaFingerprint(schema),
            }));
            assert.deepStrictEqual(resolveMcpServerDatasetArgs(tmpDir, schemaPath), ['--index', indexPath]);
        });

        test('dataset with a stale index cache version -> falls back to --dataset', () => {
            fs.writeFileSync(
                path.join(tmpDir, 'index.json'),
                JSON.stringify({ version: CURRENT_INDEX_CACHE_VERSION - 1 })
            );
            assert.deepStrictEqual(resolveMcpServerDatasetArgs(tmpDir, schemaPath), ['--dataset', tmpDir]);
        });

        test('a cache of another schema, or that names none -> --dataset', () => {
            const cache = (extra: object) => fs.writeFileSync(path.join(tmpDir, 'index.json'),
                JSON.stringify({ version: CURRENT_INDEX_CACHE_VERSION, ...extra }));
            for (const extra of [{}, { schema: 'automatic' }, { schema: schemaFingerprint({ tables: {} }) }]) {
                cache(extra);
                assert.deepStrictEqual(resolveMcpServerDatasetArgs(tmpDir, schemaPath), ['--dataset', tmpDir]);
            }
            cache({ schema: schemaFingerprint(schema) });
            assert.deepStrictEqual(resolveMcpServerDatasetArgs(tmpDir, undefined), ['--dataset', tmpDir]);
            assert.deepStrictEqual(
                resolveMcpServerDatasetArgs(tmpDir, path.join(tmpDir, 'gone.json')), ['--dataset', tmpDir]);
        });

        test('dataset with an unparseable index cache -> falls back to --dataset, does not throw', () => {
            fs.writeFileSync(path.join(tmpDir, 'index.json'), '{ not valid json');
            assert.deepStrictEqual(resolveMcpServerDatasetArgs(tmpDir, schemaPath), ['--dataset', tmpDir]);
        });
    });

    suite('resolveMcpServerDefinitionVersion', () => {
        test('no dataset -> version alone', () => {
            assert.strictEqual(resolveMcpServerDefinitionVersion('1.2.3', undefined), '1.2.3');
        });

        test('a selected dataset changes the version string', () => {
            const withDataset = resolveMcpServerDefinitionVersion('1.2.3', '/data/Ames_sub1');
            assert.strictEqual(withDataset, '1.2.3:/data/Ames_sub1');
            assert.notStrictEqual(withDataset, resolveMcpServerDefinitionVersion('1.2.3', undefined));
        });

        test('switching datasets changes the version string', () => {
            const a = resolveMcpServerDefinitionVersion('1.2.3', '/data/Ames_sub1');
            const b = resolveMcpServerDefinitionVersion('1.2.3', '/data/my_data');
            assert.notStrictEqual(a, b);
        });
    });
});
