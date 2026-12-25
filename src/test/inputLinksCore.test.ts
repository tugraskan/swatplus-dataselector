import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { IndexFile, IndexFileDatasetModel } from '../indexFileModel';
import { EnrichedSchemaIndex, describeSchemaGaps } from '../enrichedSchemaCore';
import { InputLinksIndex, comparedRows, nearRows, observeTarget, reviewRows } from '../inputLinksCore';
import { createEngineHost } from '../engineTools';
import { findOrphans } from '../datasetQuery';

const schemaPath = path.join(__dirname, '..', '..', 'resources', 'schema', 'swatplus-generated-schema.json');
const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf-8'));
const links = new InputLinksIndex(schema);

/** A private dataset: rows as `[line, values]`, keyed by table and file. */
function dataset(tables: { [table: string]: [string, Array<[number, { [c: string]: string }]>] },
    refs: IndexFile['fkReferences'] = []) {
    const index: IndexFile = { tables: {}, fkReferences: refs, fileTableMap: {} };
    for (const [table, [file, rows]] of Object.entries(tables)) {
        index.fileTableMap[file] = table;
        index.tables[table] = rows.map(([line, values]) => ({
            file: `/data/${file}`, tableName: table, lineNumber: line, pkValue: values.name, values,
        }));
    }
    return new IndexFileDatasetModel(index, schema);
}

const channels = () => dataset({
    channel_lte_cha: ['channel-lte.cha', [
        [3, { id: '1', name: 'cha1', cha_ini: 'low', cha_hyd: 'hyd1', cha_sed: 'null', cha_nut: 'nut1' }],
        [4, { id: '2', name: 'cha2', cha_ini: 'low', cha_hyd: 'hyd2', cha_sed: 'sed1', cha_nut: 'nut1' }],
    ]],
    initial_cha: ['initial.cha', [[3, { name: 'low' }]]],
    hyd_sed_lte_cha: ['hyd-sed-lte.cha', [[3, { name: 'hyd1' }], [4, { name: 'hyd2' }]]],
    // hyd1 twice, hyd2 missing, and one row nothing names.
    sed_nut_cha: ['sed_nut.cha', [[3, { name: 'hyd1' }], [4, { name: 'spare' }], [5, { name: 'hyd1' }]]],
    nutrients_cha: ['nutrients.cha', [[3, { name: 'nut1' }]]],
});

const host = (model: IndexFileDatasetModel) =>
    createEngineHost(model, { input: new EnrichedSchemaIndex(schema), links });

suite('Input links: Editor and Fortran', () => {
    test('hydc shows both targets, their lines, both names and the revision', () => {
        const text = host(channels()).lookupDocs('channel-lte.cha', 'cha_hyd');
        assert.match(text, /\*\*column 4\*\*: `cha_hyd` \/ `hydc`/);
        assert.match(text, /`hyd-sed-lte\.cha` — Editor: linked · Fortran: .*sd_channel_read\.f90:274/);
        assert.match(text, /`sed_nut\.cha` — Editor: no link · Fortran: .*sd_channel_read\.f90:282/);
        assert.match(text, /SWAT\+ 62\.0\.0 \(de210d64db\)/);
    });

    test('the Fortran name finds the same link', () => {
        assert.strictEqual(links.forColumn('channel-lte.cha', 'hydc'), links.forHeader('channel-lte.cha', 'cha_hyd'));
        assert.strictEqual(links.forHeader('channel-lte.cha', 'hydc'), undefined);
    });

    test('a row keeps its Editor connections and adds what the dataset holds', () => {
        const text = host(channels()).describeEntity('channel-lte.cha', 'cha1');
        assert.match(text, /- \*\*cha_hyd\*\* → `hyd1` in `hyd-sed-lte\.cha`/);
        assert.match(text, /`sed_nut\.cha` — .* · Dataset: 2 rows named `hyd1`, at lines 3, 5/);
        assert.match(text, /Editor and Fortran agree: `cha_ini` \(.*:225\), `cha_nut` \(.*:289\)/);
        assert.ok(!text.includes('sediment.cha'), 'a null value has no link to report');
    });

    test('a missing target row or file is stated, and no comparison is not a broken link', () => {
        const text = host(channels()).describeEntity('channel-lte.cha', 'cha2');
        assert.match(text, /`sed_nut\.cha` — .* · Dataset: no row `hyd2`/);
        assert.match(text, /`sediment\.cha` — Editor: linked · Fortran: no comparison found · Dataset: file not in the index/);
        assert.match(text, /missing evidence, not a broken link/);
    });

    test('forward: only rows the Editor link misses are added, duplicates included', () => {
        const model = channels();
        const hydc = links.forHeader('channel-lte.cha', 'cha_hyd')!;
        assert.deepStrictEqual(comparedRows(model, hydc, 'hyd1').map(r => `${r.file}:${r.line}`),
            ['/data/sed_nut.cha:3', '/data/sed_nut.cha:5']);
        assert.deepStrictEqual(comparedRows(model, hydc, 'hyd2'), []);
        assert.deepStrictEqual(comparedRows(model, hydc, 'null'), []);
        // An ordinary match and an Editor-only link add nothing.
        assert.deepStrictEqual(comparedRows(model, links.forHeader('channel-lte.cha', 'cha_nut')!, 'nut1'), []);
        assert.deepStrictEqual(comparedRows(model, links.forHeader('channel-lte.cha', 'cha_sed')!, 'sed1'), []);
    });

    test('reverse: a row only the Fortran links to names its source and evidence', () => {
        const text = host(channels()).findReferences('sed_nut.cha', 'hyd1');
        assert.match(text, /^No Editor link references `hyd1`/);
        assert.match(text, /Matched by a Fortran comparison only \(1\)/);
        assert.match(text, /`channel-lte\.cha`:3 — cha_hyd of row `cha1` \(sd_channel_read\.f90:282\)/);
        assert.match(text, /The Editor links a column of this name, which SWAT\+ does not read under it\. \(`nut`\)/);
        assert.match(host(channels()).findReferences('sed_nut.cha', 'spare'), /^Nothing references `spare`/);
    });

    test('reverse: an Editor reference is listed once, as before', () => {
        const text = host(channels()).findReferences('hyd-sed-lte.cha', 'hyd1');
        assert.match(text, /^# References to hyd-sed-lte\.cha — hyd1 \(1\)/);
        assert.ok(!text.includes('Fortran comparison only'));
        assert.match(text, /`channel-lte\.cha` column 4 .* Editor: linked · Fortran: .*:274/);
    });

    test('a row SWAT+ picks is not an orphan; its duplicate is', () => {
        const rows = (options: object) => findOrphans(channels(), 'sed_nut_cha', options).rows.map(r => `${r.pk}:${r.line}`);
        assert.deepStrictEqual(rows({ links }), ['spare:4', 'hyd1:5']);
        assert.deepStrictEqual(rows({}), ['hyd1:3', 'spare:4', 'hyd1:5']);
        assert.match(host(channels()).findOrphans('sed_nut.cha'), /not confirmed to reach them .*: `hyd1` \(line 5\)\./);
    });

    test('landuse.lum and initial.aqu: ordinary matches stay quiet, Editor-only links stay links', () => {
        const model = dataset({
            landuse_lum: ['landuse.lum', [[3, { name: 'corn_lum', mgt: 'corn_rot', urb_ro: 'buildup_washoff' }]]],
            management_sch: ['management.sch', [[3, { name: 'corn_rot' }]]],
            initial_aqu: ['initial.aqu', [[3, { name: 'initaqu1', org_min: 'no_init', pest: 'null' }]]],
            om_water_ini: ['om_water.ini', [[3, { name: 'no_init' }]]],
        });
        const lum = host(model).describeEntity('landuse.lum', 'corn_lum');
        assert.match(lum, /agree: `mgt` \(landuse_read\.f90:72\)/);
        assert.match(lum, /\*\*column 8\*\*: `urb_ro`/);
        const aqu = host(model).describeEntity('initial.aqu', 'initaqu1');
        assert.match(aqu, /`om_water\.ini` — Editor: linked · Fortran: no comparison found · Dataset: row `no_init` at line 3/);
        assert.ok(!aqu.includes('pest_water.ini'));
    });

    test('schedule lines list their comparisons and claim no row match', () => {
        const op = links.forColumn('management.sch', 'op_data1')!;
        assert.strictEqual(op.swat_name, 'op_char');
        assert.strictEqual(op.status, 'special');
        const model = dataset({ plants_plt: ['plants.plt', [[3, { name: 'corn' }]]] });
        assert.deepStrictEqual(comparedRows(model, op, 'corn'), []);
        assert.strictEqual(links.forHeader('management.sch', 'op_data1'), undefined);
    });

    test('a target whose compared column is unknown is not checked, not missing', () => {
        const target = { file: 'x', table: 't', column: null, editor: false, fortran: { evidence: [], through: [] } };
        const model = dataset({ t: ['x', [[3, { name: 'a' }]]] });
        assert.deepStrictEqual(observeTarget(model, target, 'a'), { state: 'not_checked' });
        assert.deepStrictEqual(observeTarget(model, { ...target, column: 'gone' }, 'a'), { state: 'not_checked' });
        assert.deepStrictEqual(observeTarget(model, { ...target, table: null }, 'a'), { state: 'not_indexed' });
    });

    suite('names are compared exactly', () => {
        const near = (hyd: string, names: string[]) => dataset({
            channel_lte_cha: ['channel-lte.cha', [[3, { name: 'cha1', cha_hyd: hyd }]]],
            sed_nut_cha: ['sed_nut.cha', names.map((name, i) => [i + 3, { name }])],
        });
        const hydc = links.forHeader('channel-lte.cha', 'cha_hyd')!;
        const orphans = (model: IndexFileDatasetModel) =>
            findOrphans(model, 'sed_nut_cha', { links }).rows.map(r => `${r.pk}:${r.line}`);

        test('another letter case is a hint in every direction, never a reference', () => {
            const model = near('HYD1', ['hyd1']);
            assert.match(host(model).describeEntity('channel-lte.cha', 'cha1'),
                /no row `HYD1`; `hyd1` at line 3 differs in letter case/);
            assert.deepStrictEqual(comparedRows(model, hydc, 'HYD1'), []);
            assert.deepStrictEqual(nearRows(model, hydc, 'HYD1').map(r => r.pk), ['hyd1']);
            const reverse = host(model).findReferences('sed_nut.cha', 'hyd1');
            assert.match(reverse, /^Nothing references `hyd1`/);
            assert.ok(!reverse.includes('Matched by a Fortran comparison only'));
            assert.match(reverse, /not confirmed \(1\)[^]*names `HYD1`: letter case differs/);
            assert.deepStrictEqual(orphans(model), ['hyd1:3']);
            assert.strictEqual(reviewRows(model, links).find(r => r.target === 'sed_nut.cha')?.dataset,
                '0 of 1 names have a row; 1 only in another letter case');
        });

        test('mixed-case and exact duplicates: only the first exact row is taken', () => {
            const model = near('hyd1', ['HYD1', 'hyd1', 'hyd1', 'unused']);
            assert.deepStrictEqual(orphans(model), ['HYD1:3', 'hyd1:5', 'unused:6']);
            assert.match(host(model).describeEntity('channel-lte.cha', 'cha1'),
                /2 rows named `hyd1`, at lines 4, 5 \(SWAT\+ takes line 4\)/);
            const lower = host(model).findReferences('sed_nut.cha', 'hyd1');
            assert.match(lower, /Matched by a Fortran comparison only \(1\)/);
            assert.match(lower, /not confirmed \(1\)[^]*line 5 here: SWAT\+ takes line 4/);
            const upper = host(model).findReferences('sed_nut.cha', 'HYD1');
            assert.match(upper, /^Nothing references `HYD1`/);
            assert.ok(!upper.includes('comparison only'));
        });

        test('an exact id gets its own row, and an inexact one says which it got', () => {
            const model = near('hyd1', ['HYD1', 'hyd1']);
            assert.match(host(model).describeEntity('sed_nut.cha', 'hyd1'), /_sed_nut\.cha:4_/);
            assert.match(host(model).describeEntity('sed_nut.cha', 'HYD1'), /_sed_nut\.cha:3_/);
            assert.match(host(model).describeEntity('sed_nut.cha', 'Hyd1'),
                /No row is named exactly `Hyd1`[^]*`HYD1` at line 3; `hyd1` at line 4/);
        });

        test('Editor references keep ignoring case, but go to an exact row when there is one', () => {
            const editor = (names: string[]) => dataset({
                channel_lte_cha: ['channel-lte.cha', [[3, { name: 'cha1', cha_hyd: 'HYD1' }]]],
                hyd_sed_lte_cha: ['hyd-sed-lte.cha', names.map((name, i) => [i + 3, { name }])],
            });
            const only = host(editor(['hyd1']));
            assert.match(only.findReferences('hyd-sed-lte.cha', 'hyd1'),
                /\(1\)[^]*cha_hyd of row `cha1` ⚠ _names `HYD1`; SWAT\+ compares names exactly_/);
            assert.match(only.describeEntity('channel-lte.cha', 'cha1'), /the row is `hyd1`/);
            assert.match(only.findOrphans('hyd-sed-lte.cha'), /^No rows[^]*differ in letter case.*`hyd1` \(line 3\)/);
            const both = host(editor(['hyd1', 'HYD1']));
            assert.match(both.findReferences('hyd-sed-lte.cha', 'hyd1'), /^Nothing references `hyd1`/);
            assert.match(both.findReferences('hyd-sed-lte.cha', 'HYD1'), /^# References .* \(1\)/);
        });
    });

    suite('a comparison in the source is not yet a lookup', () => {
        const reservoir = (rel: string, conds: string[], rels: string[], data: object = schema) => {
            const model = dataset({
                reservoir_res: ['reservoir.res', [[3, { name: 'res1', rel }]]],
                res_conds_dat: ['res_conds.dat', conds.map((name, i) => [i + 3, { name }])],
                res_rel_dtl: ['res_rel.dtl', rels.map((name, i) => [i + 5, { name }])],
            });
            const own = new InputLinksIndex(data as never);
            return {
                tools: createEngineHost(model, { links: own }),
                forward: comparedRows(model, own.forHeader('reservoir.res', 'rel')!, rel).map(r => r.line),
                orphans: (table: string) => findOrphans(model, table, { links: own }).rows.map(r => r.line),
            };
        };

        test('a release name without ctbl_ is looked for in res_rel.dtl only', () => {
            const { tools, forward, orphans } = reservoir('normal', ['normal'], ['normal']);
            assert.deepStrictEqual(forward, []);
            assert.match(tools.findReferences('res_conds.dat', 'normal'), /^Nothing references `normal`/);
            assert.ok(!tools.findReferences('res_conds.dat', 'normal').includes('comparison only'));
            assert.deepStrictEqual(orphans('res_conds_dat'), [3]);
            assert.deepStrictEqual(orphans('res_rel_dtl'), []);
            const text = tools.describeEntity('reservoir.res', 'res1');
            assert.match(text, /`res_conds\.dat` — Editor: no link .*res_read\.f90:123; only for names beginning with `ctbl_`.*does not look for `normal` here/);
            assert.match(text, /`res_rel\.dtl` — Editor: linked .*res_read\.f90:131; only for names not beginning with `ctbl_`/);
        });

        test('a ctbl_ name is looked for in res_conds.dat only; duplicates and missing rows', () => {
            const both = reservoir('ctbl_weir', ['ctbl_weir', 'ctbl_weir', 'other'], ['ctbl_weir']);
            assert.deepStrictEqual(both.forward, [3, 4]);
            assert.match(both.tools.findReferences('res_conds.dat', 'ctbl_weir'), /comparison only \(1\)[^]*res_read\.f90:123/);
            assert.deepStrictEqual(both.orphans('res_conds_dat'), [4, 5]);
            assert.deepStrictEqual(both.orphans('res_rel_dtl'), [5]);
            assert.match(reservoir('ctbl_gone', ['ctbl_weir'], []).tools.describeEntity('reservoir.res', 'res1'),
                /`res_conds\.dat` .*Dataset: no row `ctbl_gone`/);
        });

        test('the prefix is compared exactly too', () => {
            assert.deepStrictEqual(reservoir('CTBL_weir', ['CTBL_weir'], []).orphans('res_conds_dat'), [3]);
        });

        test('conditions reviewed in one tree are not used for another', () => {
            for (const change of [{ commit: '0123456789' }, { fingerprint: 'edited' }]) {
                const other = { ...schema, generated_from: { swatplus: { ...schema.generated_from.swatplus, ...change } } };
                const { tools, orphans } = reservoir('ctbl_weir', ['ctbl_weir'], [], other);
                assert.deepStrictEqual(orphans('res_conds_dat'), [3]);
                const text = tools.findReferences('res_conds.dat', 'ctbl_weir');
                assert.match(text, /^Nothing references[^]*not confirmed \(1\)[^]*res_read\.f90:123[^]*is not known/);
                assert.match(tools.findOrphans('res_conds.dat'), /not confirmed to reach them/);
            }
        });

        test('a comparison whose condition was not reviewed hides nothing', () => {
            const model = dataset({
                soil_plant_ini: ['soil_plant.ini', [[3, { name: 'sp1', NUT: 'nut1' }]]],
                nutrients_sol: ['nutrients.sol', [[3, { name: 'nut1' }]]],
            });
            assert.deepStrictEqual(findOrphans(model, 'nutrients_sol', { links }).rows.map(r => r.pk), ['nut1']);
            assert.match(host(model).findReferences('nutrients.sol', 'nut1'), /hru_read\.f90:88\).*is not known/);
        });
    });

    test('a schema without docs or comparisons says so instead of borrowing them', () => {
        const editor = JSON.parse(fs.readFileSync(path.join(path.dirname(schemaPath), 'swatplus-editor-schema.json'), 'utf-8'));
        const gaps = describeSchemaGaps(editor);
        assert.strictEqual(gaps, 'The schema in use has no column documentation and no Fortran comparisons.');
        assert.strictEqual(describeSchemaGaps(schema), undefined);
        const tools = createEngineHost(channels(), {
            input: new EnrichedSchemaIndex(editor), links: new InputLinksIndex(editor), gaps });
        assert.match(tools.lookupDocs('channel-lte.cha', 'cha_hyd'), /^No documentation .* has no column documentation/);
        assert.match(tools.describeEntity('channel-lte.cha', 'cha1'), /\*\*cha_hyd\*\* → `hyd1`/);
    });

    test('the review list covers only differing links with values in this dataset', () => {
        const rows = reviewRows(channels(), links);
        assert.deepStrictEqual(rows.map(r => [r.position, r.target, r.editor, r.dataset]), [
            ['4', 'hyd-sed-lte.cha', 'linked', '2 of 2 names have a row'],
            ['4', 'sed_nut.cha', 'no link', '1 of 2 names have a row'],
            ['5', 'sediment.cha', 'linked', 'file not in the index'],
        ]);
    });

    test('the review list stays quick on a large basin', () => {
        const many = Array.from({ length: 5000 }, (_, i) => i);
        const model = dataset({
            channel_lte_cha: ['channel-lte.cha', many.map(i => [i + 3, { name: `c${i}`, cha_hyd: `h${i}` }])],
            sed_nut_cha: ['sed_nut.cha', many.map(i => [i + 3, { name: `h${i}` }])],
        });
        const started = Date.now();
        assert.strictEqual(reviewRows(model, links)[1].dataset, '5000 of 5000 names have a row');
        assert.ok(Date.now() - started < 1500);
    });

    test('a schema without the section changes nothing', () => {
        const none = new InputLinksIndex({});
        const model = channels();
        const plain = createEngineHost(model, {});
        const empty = createEngineHost(model, { links: none });
        assert.strictEqual(empty.describeEntity('channel-lte.cha', 'cha1'), plain.describeEntity('channel-lte.cha', 'cha1'));
        assert.strictEqual(empty.findReferences('sed_nut.cha', 'hyd1'), plain.findReferences('sed_nut.cha', 'hyd1'));
    });
});
