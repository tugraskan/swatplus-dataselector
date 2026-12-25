/**
 * SWAT+ dataset MCP server.
 *
 * Exposes the headless dataset engine as MCP tools so any client (Claude Code,
 * Claude Desktop, …) can answer questions about an indexed SWAT+ dataset —
 * "describe hru 81", "what references this soil", "what does this column mean".
 *
 * Standalone (no vscode). Build with `node esbuild.js` → `dist/mcp-server.js`.
 *
 * Usage:
 *   node dist/mcp-server.js                            # docs-only (lookup_docs)
 *   node dist/mcp-server.js --index <pandas-index.json> [--schema <generated.json>]
 *                           [--output-schema <output.json>]
 *   node dist/mcp-server.js --dataset <TxtInOut-dir>   # builds the index first
 *
 * The index is the JSON produced by `scripts/pandas_indexer.py`. When --dataset
 * is given instead of --index, the server builds it via that script (requires
 * python3 + pandas on PATH). With neither, the server runs in docs-only mode:
 * lookup_docs works from the shipped schemas; the dataset tools return no results.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { IndexFileDatasetModel, IndexFile } from '../indexFileModel';
import { EngineDocs } from '../datasetEngineCore';
import { EnrichedSchemaIndex, OutputSchemaIndex, describeSchemaGaps } from '../enrichedSchemaCore';
import {
    cachedSchemaFingerprint, describeIndexProblem, describeSchemaMismatch, schemaFingerprint,
} from '../indexCacheUtils';
import { createEngineHost } from '../engineTools';
import { InputLinksIndex } from '../inputLinksCore';
import {
    RunOutcome,
    countIndexedRows,
    describeDatasetProblem,
    resolvePython,
    summarizeRun,
} from './datasetRuntime';
import {
    CIO_FINDING_KINDS,
    CIO_GAP_REASONS,
    CIO_PREFLIGHT_ERROR_CODES,
    CIO_PREFLIGHT_VERSION,
    CIO_READ_KINDS,
    CIO_SECTION_OUTCOMES,
    CioFileIdentity,
    CioPreflight,
    CioPreflightErrorCode,
    CioPreflightIdentity,
    cioPreflightError,
    describeCioPreflight,
    preflightCio,
} from './cioCheck';
import { InputSourceFacts, resolveSourceTree } from './inputCrossChecks';
import { CommandSpec, pythonCandidates, tamanduaCommands } from '../schemaSourceCore';
import {
    INPUT_CHECK_NAMES,
    INPUT_CHECK_STATES,
    INPUT_FILE_OUTCOMES,
    INPUT_ISSUE_KINDS,
    INPUT_ISSUE_SEVERITIES,
    INPUT_PREFLIGHT_ERROR_CODES,
    INPUT_PREFLIGHT_VERSION,
    INPUT_UNCHECKED_REASONS,
    INPUT_UNJUDGED_REASONS,
    DatasetFile,
    InputExpectations,
    InputPreflight,
    describeInputPreflight,
    compactInputPreflight,
    InputDetail,
    expectationsFrom,
    inputPreflightError,
    preflightInputs,
} from './inputCheck';

interface CliArgs {
    index?: string;
    dataset?: string;
    schema?: string;
    outputSchema?: string;
    metadata?: string;
    scripts?: string;
    /** Default SWAT+ executable for run_dataset. */
    exe?: string;
    /** SWAT+ source tree, for check_dataset's expectations. */
    source?: string;
    /** Tamandua `swatplus-layouts` JSON, for check_inputs' expectations. */
    layouts?: string;
}

function parseArgs(argv: string[]): CliArgs {
    const args: CliArgs = {};
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const next = () => argv[++i];
        switch (arg) {
            case '--index': args.index = next(); break;
            case '--dataset': args.dataset = next(); break;
            case '--schema': args.schema = next(); break;
            case '--output-schema': args.outputSchema = next(); break;
            case '--metadata': args.metadata = next(); break;
            case '--scripts': args.scripts = next(); break;
            case '--exe': args.exe = next(); break;
            case '--source': args.source = next(); break;
            case '--layouts': args.layouts = next(); break;
        }
    }
    return args;
}

/** Resolve a shipped schema file (repo/vsix layout, or a flat release download). */
function defaultSchemaPath(fileName: string): string {
    // Checks the in-repo/vsix layout (dist/ → ../resources/schema) and, for flat
    // release downloads, alongside the bundle and the current directory.
    const candidates = [
        path.join(__dirname, '..', 'resources', 'schema', fileName),
        path.join(__dirname, fileName),
        path.join(process.cwd(), fileName),
    ];
    return candidates.find(p => fs.existsSync(p)) ?? candidates[0];
}

function loadJson<T>(filePath: string): T {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
}

/**
 * Whether an interpreter actually runs.
 *
 * `--version` rather than a bare launch, because the Windows Store alias that
 * occupies `python3` on a machine with no python3 installed does answer when
 * spawned -- it prints an advertisement and exits non-zero -- so only a
 * successful exit distinguishes it from a real interpreter.
 */
function pythonWorks(command: string, args: string[]): boolean {
    try {
        const probe = spawnSync(command, [...args, '--version'], {
            encoding: 'utf-8',
            timeout: 10_000,
        });
        return probe.status === 0;
    } catch {
        return false;
    }
}

/** Build a pandas index for a dataset dir via the bundled python script. */
function buildIndex(datasetDir: string, args: CliArgs): string {
    const scriptsDir = args.scripts ?? path.join(__dirname, '..', 'scripts');
    const script = path.join(scriptsDir, 'pandas_indexer.py');
    const schema = args.schema ?? defaultSchemaPath('swatplus-generated-schema.json');
    const metadata = args.metadata ?? defaultSchemaPath('txtinout-metadata.json');
    const outPath = path.join(os.tmpdir(), `swat-index-${Date.now()}.json`);

    const python = resolvePython(pythonWorks);
    if (!python) {
        throw new Error(
            'no working python interpreter found (tried python3, python, py -3). '
            + 'The index is built by scripts/pandas_indexer.py, which needs '
            + 'python with pandas on PATH.'
        );
    }
    const result = spawnSync(python.command, [
        ...python.args,
        script, '--dataset', datasetDir, '--schema', schema,
        '--metadata', metadata, '--output', outPath,
    ], { encoding: 'utf-8', maxBuffer: 200 * 1024 * 1024 });
    if (result.status !== 0) {
        throw new Error(`pandas_indexer.py failed: ${result.stderr || result.stdout}`);
    }
    return outPath;
}

function textResult(text: string) {
    return { content: [{ type: 'text' as const, text }] };
}

/**
 * The structured result of `check_dataset`, as advertised to clients.
 *
 * Strict objects, so a field added to {@link CioPreflight} without being
 * declared here fails the server's own output validation instead of reaching
 * a client that rejects it. An `error` result has the same shape, because some
 * clients validate structured content even on an error result.
 */
const cioFileIdentity = z.strictObject({
    path: z.string(),
    sha256: z.string(),
    bytes: z.number().int().nonnegative(),
});
const cioGap = z.strictObject({
    where: z.enum(['source', 'dataset']),
    reason: z.enum(CIO_GAP_REASONS),
    position: z.number().int().nullable(),
    variable: z.string().nullable(),
    line: z.number().int().nullable(),
    detail: z.string(),
});
const cioPreflightOutput = z.strictObject({
    check_version: z.literal(CIO_PREFLIGHT_VERSION),
    status: z.enum(['pass', 'fail', 'inconclusive', 'error']),
    summary: z.string(),
    error: z.strictObject({
        code: z.enum(CIO_PREFLIGHT_ERROR_CODES),
        message: z.string(),
    }).nullable(),
    dataset: z.strictObject({
        dir: z.string().nullable(),
        file_cio: cioFileIdentity.nullable(),
    }),
    source: z.strictObject({
        dir: z.string().nullable(),
        readcio_read: cioFileIdentity.nullable(),
        input_file_module: cioFileIdentity.nullable(),
    }),
    coverage: z.strictObject({
        complete: z.boolean(),
        expected_sections: z.number().int().nonnegative(),
        resolved_sections: z.number().int().nonnegative(),
        checked_sections: z.number().int().nonnegative(),
        observed_sections: z.number().int().nonnegative(),
        unresolved: z.array(cioGap),
        unsupported: z.array(cioGap),
        unjudged: z.array(z.strictObject({
            position: z.number().int(),
            variable: z.string(),
            source_line: z.number().int(),
            line: z.number().int().nullable(),
        })),
    }),
    sections: z.array(z.strictObject({
        position: z.number().int(),
        variable: z.string(),
        read_kind: z.enum(CIO_READ_KINDS),
        source_line: z.number().int(),
        type_name: z.string().nullable(),
        expected: z.number().int().nullable(),
        label: z.string().nullable(),
        line: z.number().int().nullable(),
        found: z.number().int().nullable(),
        outcome: z.enum(CIO_SECTION_OUTCOMES),
        form: z.number().int().positive().nullable(),
    })),
    findings: z.array(z.strictObject({
        kind: z.enum(CIO_FINDING_KINDS),
        severity: z.enum(['error', 'note']),
        position: z.number().int().nullable(),
        line: z.number().int().nullable(),
        label: z.string().nullable(),
        variable: z.string().nullable(),
        type_name: z.string().nullable(),
        expected: z.number().int().nullable(),
        found: z.number().int().nullable(),
        missing_fields: z.array(z.strictObject({
            name: z.string(),
            fallback: z.string().nullable(),
        })),
        position_assumed: z.boolean(),
        message: z.string(),
    })),
});

const inputPreflightOutput = z.strictObject({
    check_version: z.literal(INPUT_PREFLIGHT_VERSION),
    status: z.enum(['pass', 'fail', 'inconclusive', 'error']),
    summary: z.string(),
    error: z.strictObject({
        code: z.enum(INPUT_PREFLIGHT_ERROR_CODES),
        message: z.string(),
    }).nullable(),
    dataset: z.strictObject({
        dir: z.string().nullable(),
        file_cio: cioFileIdentity.nullable(),
    }),
    expectations: z.strictObject({
        origin: z.enum(['layouts', 'schema']),
        swatplus: z.strictObject({
            commit: z.string().nullable(),
            describe: z.string().nullable(),
        }),
        path: z.string().nullable(),
        sha256: z.string().nullable(),
    }).nullable(),
    source: z.strictObject({
        dir: z.string(),
        commit: z.string().nullable(),
        dtbl_lum_read: cioFileIdentity.nullable(),
        actions: cioFileIdentity.nullable(),
        problem: z.string().nullable(),
    }).nullable(),
    detail: z.enum(['summary', 'full']),
    omitted: z.strictObject({
        matching_files: z.number().int().nonnegative(),
        findings: z.number().int().nonnegative(),
    }),
    coverage: z.strictObject({
        complete: z.boolean(),
        named_files: z.number().int().nonnegative(),
        checked_files: z.number().int().nonnegative(),
        unchecked_files: z.number().int().nonnegative(),
        unjudged_rows: z.number().int().nonnegative(),
        unjudged: z.array(z.strictObject({
            file: z.string(),
            line: z.number().int(),
            reason: z.enum(INPUT_UNJUDGED_REASONS),
        })),
    }),
    checks: z.array(z.strictObject({
        name: z.enum(INPUT_CHECK_NAMES),
        state: z.enum(INPUT_CHECK_STATES),
        reason: z.string().nullable(),
    })),
    files: z.array(z.strictObject({
        label: z.string(),
        cio_line: z.number().int(),
        file: z.string(),
        outcome: z.enum(INPUT_FILE_OUTCOMES),
        reason: z.enum(INPUT_UNCHECKED_REASONS).nullable(),
        identity: cioFileIdentity.nullable(),
        read_at: z.string().nullable(),
        needed: z.number().int().nullable(),
        rows_checked: z.number().int().nonnegative(),
        rows_unjudged: z.number().int().nonnegative(),
        short_rows: z.number().int().nonnegative(),
        bad_value_rows: z.number().int().nonnegative(),
    })),
    findings: z.array(z.strictObject({
        file: z.string(),
        line: z.number().int(),
        at_end: z.boolean(),
        found: z.number().int(),
        needed: z.number().int(),
        missing_columns: z.array(z.string()),
        read_at: z.string(),
        message: z.string(),
    })),
    issues: z.array(z.strictObject({
        kind: z.enum(INPUT_ISSUE_KINDS),
        severity: z.enum(INPUT_ISSUE_SEVERITIES),
        file: z.string(),
        line: z.number().int().nullable(),
        message: z.string(),
        rows: z.number().int().optional(),
        lines: z.array(z.number().int()).optional(),
        column: z.number().int().optional(),
        field: z.string().optional(),
        path: z.string().nullable().optional(),
        vartype: z.string().nullable().optional(),
        header: z.string().nullable().optional(),
        value: z.string().optional(),
        lost_columns: z.array(z.string()).optional(),
        read_at: z.string().optional(),
        action: z.string().optional(),
        option: z.string().optional(),
        database: z.string().optional(),
        tables: z.array(z.string()).optional(),
        tables_in_use: z.array(z.string()).optional(),
        variable: z.string().optional(),
        stations: z.number().int().optional(),
        files: z.number().int().optional(),
        files_ending_early: z.number().int().optional(),
        last_record: z.strictObject({ year: z.number().int(), day: z.number().int() }).optional(),
        sim_end: z.strictObject({ year: z.number().int(), day: z.number().int() }).optional(),
        days_short: z.number().int().optional(),
        missing_days: z.number().int().optional(),
        total_days: z.number().int().optional(),
        missing_share: z.number().optional(),
        flagged_days: z.number().int().optional(),
        days_before_records: z.number().int().optional(),
        days_after_records: z.number().int().optional(),
        gap_days: z.number().int().optional(),
        crop: z.string().optional(),
        community: z.string().optional(),
        land_uses: z.array(z.string()).optional(),
        schedules: z.array(z.string()).optional(),
        hrus: z.number().int().optional(),
    })),
});

function inputPreflightResult(full: InputPreflight, detail: InputDetail = 'full') {
    const result = detail === 'summary' ? compactInputPreflight(full) : full;
    return {
        content: [{ type: 'text' as const, text: describeInputPreflight(result, detail) }],
        structuredContent: { ...result },
        ...(result.status === 'error' ? { isError: true } : {}),
    };
}

/** The tree's own commit. A build's private copy may sit inside some other repository, whose HEAD says nothing about it. */
function sourceCommit(sourceDir: string): string | null {
    const head = spawnSync('git', ['-C', sourceDir, 'rev-parse', '--show-toplevel', 'HEAD'], { encoding: 'utf-8' });
    const [top, commit] = head.status === 0 ? head.stdout.trim().split(/\r?\n/) : [];
    try {
        return top && commit && fs.realpathSync(top) === fs.realpathSync(sourceDir) ? commit : null;
    } catch {
        return null;
    }
}

/** What the decision-table check needs of a source tree, with the bytes read and their commit. */
function readInputSource(sourceDir: string): InputSourceFacts {
    const tree = resolveSourceTree(sourceDir, {
        isFile: file => { try { return fs.statSync(file).isFile(); } catch { return false; } },
        isDir: dir => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } },
        join: path.join,
        dirname: path.dirname,
        basename: path.basename,
    });
    if ('problem' in tree) {
        return { dir: sourceDir, commit: null, dtblLumRead: null, actions: null, problem: tree.problem };
    }
    const read = (name: string) => {
        const file = path.join(tree.src, name);
        try {
            const bytes = fs.readFileSync(file);
            return { text: bytes.toString('utf-8'), identity: fileIdentity(file, bytes) };
        } catch {
            return null;
        }
    };
    return {
        dir: tree.root,
        commit: sourceCommit(tree.root),
        dtblLumRead: read('dtbl_lum_read.f90'),
        actions: read('actions.f90'),
    };
}

/** Tamandua's layouts of a source tree, or why there are none. A no-op in milliseconds when the facts are current. */
function exportSourceLayouts(sourceDir: string): { path: string } | { why: string } {
    const key = createHash('sha1').update(path.resolve(sourceDir)).digest('hex').slice(0, 12);
    const folder = path.join(os.tmpdir(), `swatplus-input-layouts-${key}`);
    const facts = path.join(folder, 'swatplus-facts.json');
    const out = path.join(folder, 'swatplus-layouts.json');
    const pythons = pythonCandidates(process.env, process.platform);
    const runFirst = (commands: CommandSpec[]) => commands.some(({ command, args }) =>
        spawnSync(command, args, { encoding: 'utf-8', timeout: 180_000, shell: false }).status === 0);
    try {
        fs.mkdirSync(folder, { recursive: true });
    } catch (err) {
        return { why: err instanceof Error ? err.message : String(err) };
    }
    if (!runFirst(tamanduaCommands('swatplus-build', ['--source', sourceDir, '--facts', facts, '--no-rhs', '--quiet'], pythons))) {
        return { why: 'Tamandua could not index it (swatplus-build)' };
    }
    if (!runFirst(tamanduaCommands('swatplus-layouts', ['--facts', facts, '--out', out], pythons))) {
        return { why: 'Tamandua could not list its layouts (swatplus-layouts)' };
    }
    return { path: out };
}

/** A named file, found case-insensitively as SWAT+ finds it on Windows. */
function readDatasetFile(datasetDir: string, name: string, listing: string[]): DatasetFile {
    const entry = listing.find(item => item === name)
        ?? listing.find(item => item.toLowerCase() === name.toLowerCase());
    if (entry === undefined) {
        return { kind: 'missing' };
    }
    const filePath = path.join(datasetDir, entry);
    try {
        if (!fs.statSync(filePath).isFile()) {
            return { kind: 'missing' };
        }
        const bytes = fs.readFileSync(filePath);
        return { kind: 'text', text: bytes.toString('utf-8'), identity: fileIdentity(filePath, bytes) };
    } catch (err) {
        return { kind: 'unreadable', message: err instanceof Error ? err.message : String(err) };
    }
}

/** The text `check_dataset` has always returned, plus the same result structured. */
function preflightResult(result: CioPreflight) {
    return {
        content: [{ type: 'text' as const, text: describeCioPreflight(result) }],
        structuredContent: { ...result },
        ...(result.status === 'error' ? { isError: true } : {}),
    };
}

function fileIdentity(filePath: string, bytes: Buffer): CioFileIdentity {
    return {
        path: path.resolve(filePath),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.length,
    };
}

function main(): void {
    const args = parseArgs(process.argv.slice(2));

    let indexPath = args.index;
    if (!indexPath && args.dataset) {
        indexPath = buildIndex(args.dataset, args);
    }
    // One schema for the index, the link edges, the docs and the comparisons.
    // A passed schema is used as it is, whatever its name. One without docs has
    // none here either: another schema's could be for another SWAT+ revision.
    const schemaPath = args.schema ?? defaultSchemaPath('swatplus-generated-schema.json');
    const outputSchemaPath = args.outputSchema ?? defaultSchemaPath('swatplus-output-schema.json');

    // A dataset is optional: without --index/--dataset the server still serves
    // documentation (lookup_docs), which needs only the schemas. The dataset
    // tools then report "no record"/"could not resolve" rather than failing.
    const index: IndexFile = indexPath
        ? loadJson<IndexFile>(indexPath)
        : { tables: {}, fkReferences: [], fileTableMap: {} };
    const indexProblem = describeIndexProblem(index);
    if (indexProblem) {
        throw new Error(`Cannot use --index ${indexPath}: ${indexProblem}. Rebuild the index in VS Code, `
            + 'or start the server with --dataset <TxtInOut-dir> to build one.');
    }
    if (!indexPath) {
        process.stderr.write(
            'note: no --index/--dataset given; running in docs-only mode '
            + '(lookup_docs works; dataset tools return no results).\n');
    }
    const readSchema = () => {
        const raw = loadJson<{ tables: { [f: string]: { columns?: unknown[] } } }>(schemaPath);
        if (!raw || typeof raw.tables !== 'object') {
            throw new Error(`Cannot use the schema ${schemaPath}: it has no tables.`);
        }
        const gaps = describeSchemaGaps(raw);
        if (gaps) {
            process.stderr.write(`note: ${schemaPath}: ${gaps}\n`);
        }
        const docs: EngineDocs = {
            input: new EnrichedSchemaIndex(raw as never),
            output: fs.existsSync(outputSchemaPath)
                ? new OutputSchemaIndex(loadJson(outputSchemaPath))
                : undefined,
            links: new InputLinksIndex(raw as never),
            gaps,
        };
        return { raw, docs };
    };
    const schema = readSchema();
    const mismatch = describeSchemaMismatch(index, schemaFingerprint(schema.raw));
    if (mismatch) {
        throw new Error(`Cannot use --index ${indexPath} with the schema ${schemaPath}: ${mismatch}. `
            + 'Pass the schema it was built with as --schema, rebuild the index, or start the server '
            + 'with --dataset <TxtInOut-dir> to build one.');
    }
    if ((index as { version?: unknown }).version !== undefined && !cachedSchemaFingerprint(index)) {
        process.stderr.write(`note: ${indexPath} does not say which schema it was built with, so it is `
            + `not checked against ${schemaPath}. Rebuild the index if they may differ.\n`);
    }
    const model = new IndexFileDatasetModel(index, schema.raw as never);

    // Shared host so the MCP tools behave identically to the @swat chat participant.
    //
    // Held in mutable state rather than a const because `select_dataset` swaps
    // it: the dataset used to be fixed by the command line for the life of the
    // process, which meant an agent handed a new dataset could do nothing with
    // it. Every tool below reads `state.host` at call time so a swap takes
    // effect immediately and no handler closes over a stale model.
    const state: {
        host: ReturnType<typeof createEngineHost>;
        datasetDir?: string;
        indexPath?: string;
    } = {
        host: createEngineHost(model, schema.docs),
        datasetDir: args.dataset,
        indexPath,
    };

    const server = new McpServer({ name: 'swatplus-dataset', version: '0.1.0' });

    server.registerTool('describe_entity', {
        title: 'Describe a SWAT+ entity',
        description: 'Describe one entity (its columns, documented meanings, resolved '
            + 'foreign-key connections, and incoming references). Example: entity="hru", id="81".',
        inputSchema: {
            entity: z.string().describe('Entity kind (hru, aquifer, channel…), file name, or table name'),
            id: z.string().describe('The entity id or name, e.g. "81" or "soil_01-h1"'),
        },
    }, async ({ entity, id }) => textResult(state.host.describeEntity(entity, id)));

    server.registerTool('find_references', {
        title: 'Find references to a SWAT+ entity',
        description: 'List the rows that reference a given entity (reverse lookup), '
            + 'including name-pointer references. Example: entity="soils.sol", id="soil_01-h1".',
        inputSchema: {
            entity: z.string().describe('Entity kind, file name, or table name'),
            id: z.string().describe('The entity id or name'),
        },
    }, async ({ entity, id }) => textResult(state.host.findReferences(entity, id)));

    server.registerTool('lookup_docs', {
        title: 'Look up SWAT+ file/column documentation',
        description: 'Return source-backed documentation for an input or output file, '
            + 'and optionally a single column (meaning, units, type, default, source line). '
            + 'Works without a dataset. Example: file="aquifer.aqu", column="gw_flo".',
        inputSchema: {
            file: z.string().describe('Input or output file name, e.g. "aquifer.aqu" or "aquifer_day.txt"'),
            column: z.string().optional().describe('Optional column name'),
        },
    }, async ({ file, column }) => textResult(state.host.lookupDocs(file, column)));

    server.registerTool('list_entities', {
        title: 'List entity ids in a SWAT+ table',
        description: 'List the ids/names of rows in an entity table, to discover what '
            + 'can be described. Example: entity="hru".',
        inputSchema: {
            entity: z.string().describe('Entity kind, file name, or table name'),
            limit: z.number().int().positive().max(1000).optional()
                .describe('Maximum ids to return (default 100)'),
        },
    }, async ({ entity, limit }) => textResult(state.host.listEntities(entity, limit)));

    const operatorEnum = z.enum(['equals', 'contains', 'gt', 'gte', 'lt', 'lte', 'in', 'is_empty']);

    server.registerTool('query_rows', {
        title: 'Query rows in a SWAT+ table',
        description: 'Find rows in a table matching one or more column predicates. '
            + 'Operators: equals, contains, gt, gte, lt, lte, in (comma-separated), is_empty. '
            + 'Example: entity="channel.cha", predicates=[{column:"slope",operator:"gt",value:"0.1"}].',
        inputSchema: {
            entity: z.string().describe('Entity kind, file name, or table name'),
            predicates: z.array(z.object({
                column: z.string(),
                operator: operatorEnum,
                value: z.string().optional(),
                negate: z.boolean().optional(),
            })).describe('Column predicates to match'),
            match: z.enum(['all', 'any']).optional().describe('Combine predicates with all (AND) or any (OR); default all'),
            limit: z.number().int().positive().max(1000).optional().describe('Max rows (default 100)'),
        },
    }, async ({ entity, predicates, match, limit }) =>
        textResult(state.host.queryRows(entity, predicates, { match, limit })));

    server.registerTool('find_orphans', {
        title: 'Find unreferenced rows in a SWAT+ table',
        description: 'List rows in a table that nothing references — candidates for unused/dead '
            + 'data. Example: entity="soils.sol".',
        inputSchema: {
            entity: z.string().describe('Entity kind, file name, or table name'),
            limit: z.number().int().positive().max(1000).optional().describe('Max rows (default 100)'),
        },
    }, async ({ entity, limit }) => textResult(state.host.findOrphans(entity, limit)));


    server.registerTool('select_dataset', {
        title: 'Make a SWAT+ dataset the active one',
        description: 'Point every dataset tool at a different SWAT+ dataset directory '
            + '(the folder holding file.cio). Builds the pandas index for it, which takes '
            + 'a few seconds on a large dataset, then describe_entity, query_rows, '
            + 'find_references, find_orphans and run_dataset all work against it. '
            + 'Example: path="C:/work/TxtInOut".',
        inputSchema: {
            path: z.string().describe('Dataset directory: the folder containing file.cio'),
        },
    }, async ({ path: datasetDir }) => {
        const problem = describeDatasetProblem(
            datasetDir,
            p => fs.existsSync(p),
            p => fs.statSync(p).isDirectory(),
        );
        if (problem) {
            return textResult(`Not switched: ${problem}.`);
        }

        let built: string;
        let current: ReturnType<typeof readSchema>;
        try {
            // Read again: the file may have been rebuilt since the server started,
            // and the index is built from it as it is now.
            current = readSchema();
            built = buildIndex(datasetDir, args);
        } catch (err) {
            // The previous dataset stays active. A failed switch that also
            // cleared the old one would leave every other tool answering
            // "no record" with nothing saying why.
            return textResult(
                `Could not index ${datasetDir}, so the active dataset is unchanged`
                + `${state.datasetDir ? ` (${state.datasetDir})` : ''}.\n`
                + (err instanceof Error ? err.message : String(err)),
            );
        }

        const loaded = loadJson<IndexFile>(built);
        state.host = createEngineHost(
            new IndexFileDatasetModel(loaded, current.raw as never),
            current.docs,
        );
        state.datasetDir = datasetDir;
        state.indexPath = built;

        const tables = Object.keys(loaded.tables ?? {});
        const rows = countIndexedRows(loaded.tables ?? {});
        return textResult(
            `Active dataset is now ${datasetDir}.\n`
            + `${tables.length} table(s), ${rows} row(s) indexed.\n`
            + 'describe_entity, query_rows, find_references, find_orphans and '
            + 'run_dataset now work against this dataset.',
        );
    });

    server.registerTool('check_dataset', {
        title: 'Check a SWAT+ dataset against the code that reads it',
        description: 'Check the dataset\'s file.cio for rows that are short of values, '
            + 'which is the failure worth catching before a run: list-directed input '
            + 'spans records to fill its item list, so a short row silently consumes '
            + 'the next line and every row after it is read shifted by one. The crash '
            + 'then surfaces far away, typically as a subscript error in an unrelated '
            + 'routine. Expectations come from the Fortran source, so an older branch '
            + 'expects an older file.cio and a matching dataset passes. Run this before '
            + 'run_dataset. The structured result says pass, fail or inconclusive, '
            + 'and how much of file.cio could be checked; only a pass with complete '
            + 'coverage means every row was judged.',
        inputSchema: {
            dataset: z.string().optional()
                .describe('Dataset directory; defaults to the active dataset'),
            source: z.string().optional()
                .describe('SWAT+ source tree to read expectations from; defaults to '
                    + 'the server\'s --source'),
        },
        outputSchema: cioPreflightOutput,
    }, async ({ dataset, source }) => {
        const datasetDir = dataset ?? state.datasetDir;
        const sourceDir = source ?? args.source;
        const identity: CioPreflightIdentity = {
            dataset: { dir: datasetDir ?? null, file_cio: null },
            source: { dir: sourceDir ?? null, readcio_read: null, input_file_module: null },
        };
        const failure = (code: CioPreflightErrorCode, message: string) =>
            preflightResult(cioPreflightError(code, message, identity));

        if (!datasetDir) {
            return failure('no_dataset',
                'No dataset to check. Call select_dataset first, or pass `dataset`.',
            );
        }
        if (!sourceDir) {
            return failure('no_source',
                'No SWAT+ source tree to read expectations from. Pass `source`, or '
                + 'start this server with --source <swatplus repo>. The check '
                + 'compares file.cio against the types in src/input_file_module.f90, '
                + 'so it needs the source that will read the dataset -- which is '
                + 'also what makes it correct on an older branch.',
            );
        }

        const cioPath = path.join(datasetDir, 'file.cio');
        const readcioPath = path.join(sourceDir, 'src', 'readcio_read.f90');
        const modulePath = path.join(sourceDir, 'src', 'input_file_module.f90');
        for (const [label, needed, code] of [
            ['dataset', cioPath, 'dataset_file_missing'],
            ['source', readcioPath, 'source_file_missing'],
            ['source', modulePath, 'source_file_missing'],
        ] as const) {
            if (!fs.existsSync(needed)) {
                return failure(code, `Cannot check: no ${needed} (${label} path wrong?).`);
            }
        }

        let bytes: { cio: Buffer; readcio: Buffer; module: Buffer };
        try {
            bytes = {
                cio: fs.readFileSync(cioPath),
                readcio: fs.readFileSync(readcioPath),
                module: fs.readFileSync(modulePath),
            };
        } catch (err) {
            return failure('read_failed',
                `Cannot check: ${err instanceof Error ? err.message : String(err)}`);
        }
        // Hashed from the same bytes that are checked, so the identity names
        // exactly what the verdict is about.
        identity.dataset.file_cio = fileIdentity(cioPath, bytes.cio);
        identity.source.readcio_read = fileIdentity(readcioPath, bytes.readcio);
        identity.source.input_file_module = fileIdentity(modulePath, bytes.module);
        return preflightResult(preflightCio(
            bytes.cio.toString('utf-8'),
            bytes.readcio.toString('utf-8'),
            bytes.module.toString('utf-8'),
            identity,
        ));
    });

    // Expectations are read once per version of a file and kept: a layouts file is large.
    const expectationCache = new Map<string, { expectations: InputExpectations; sha256: string }>();
    const loadExpectations = (file: string): { expectations: InputExpectations; sha256: string } | string => {
        let bytes: Buffer;
        let parsed: unknown;
        let cacheKey: string;
        try {
            const { mtimeMs, size } = fs.statSync(file);
            cacheKey = `${file}|${mtimeMs}|${size}`;
            const cached = expectationCache.get(cacheKey);
            if (cached) {
                return cached;
            }
            bytes = fs.readFileSync(file);
            parsed = JSON.parse(bytes.toString('utf-8'));
        } catch (err) {
            return `Cannot read the expectations ${file}: ${err instanceof Error ? err.message : String(err)}`;
        }
        const expectations = expectationsFrom(parsed);
        if (!expectations) {
            return `${file} is neither a swatplus-layouts file nor a generated schema.`;
        }
        const loaded = { expectations, sha256: createHash('sha256').update(bytes).digest('hex') };
        expectationCache.set(cacheKey, loaded);
        return loaded;
    };

    server.registerTool('check_inputs', {
        title: 'Check the files file.cio names against what SWAT+ reads',
        description: 'Open every file the dataset\'s file.cio names and walk the values on '
            + 'each data line against the read statement SWAT+ uses for that file. A line '
            + 'short of values makes the list-directed read carry on into the next line, so '
            + 'every record after it is read shifted. A value that cannot be read as its '
            + 'field\'s type stops the read: the rest of that record silently keeps its code '
            + 'defaults. Then checks what no single line shows: lum.dtl actions against the '
            + 'source that maps and runs them, weather records against time.sim, and crops '
            + 'that start as n with nothing to plant them; see `issues`. check_dataset judges '
            + 'file.cio itself; this judges the files it points to. Expectations come from one '
            + 'SWAT+ source, named in expectations.swatplus: `layouts`, else layouts exported '
            + 'from `source` with Tamandua, else the schema this server ships. Files with no '
            + 'read layout, renamed files, and lines with quotes, commas or repeat counts are '
            + 'reported as not judged; a pass needs every named file checked and every check '
            + 'that applies run.',
        inputSchema: {
            dataset: z.string().optional()
                .describe('Dataset directory; defaults to the active dataset'),
            layouts: z.string().optional()
                .describe('Tamandua swatplus-layouts JSON for the SWAT+ source that will read '
                    + 'the dataset; defaults to the server\'s --layouts, then layouts exported '
                    + 'from `source`, then its shipped schema'),
            source: z.string().optional()
                .describe('SWAT+ source tree that will read the dataset, for lum.dtl action names '
                    + 'and, with no layouts given, the layouts; the checkout root or its src folder; '
                    + 'defaults to the server\'s --source'),
            detail: z.enum(['summary', 'full']).optional()
                .describe('summary (default): errors first, repeated warnings and notes grouped with '
                    + 'counts, and only the files that did not match; full: every issue, file and finding'),
        },
        outputSchema: inputPreflightOutput,
    }, async ({ dataset, layouts, source, detail }) => {
        const datasetDir = dataset ?? state.datasetDir;
        if (!datasetDir) {
            return inputPreflightResult(inputPreflightError('no_dataset',
                'No dataset to check. Call select_dataset first, or pass `dataset`.', null));
        }
        const cioPath = path.join(datasetDir, 'file.cio');
        if (!fs.existsSync(cioPath)) {
            return inputPreflightResult(inputPreflightError('dataset_file_missing',
                `Cannot check: no ${cioPath} (dataset path wrong?).`, datasetDir));
        }
        let cio: Buffer;
        let listing: string[];
        try {
            cio = fs.readFileSync(cioPath);
            listing = fs.readdirSync(datasetDir);
        } catch (err) {
            return inputPreflightResult(inputPreflightError('read_failed',
                `Cannot check: ${err instanceof Error ? err.message : String(err)}`, datasetDir));
        }
        const fileCio = fileIdentity(cioPath, cio);
        const sourceDir = source ?? args.source;
        const sourceFacts = sourceDir ? readInputSource(sourceDir) : undefined;
        // The layouts of the version that will run; the shipped schema is one release, named in the result.
        const exported = !layouts && !args.layouts && sourceFacts && !sourceFacts.problem
            ? exportSourceLayouts(sourceFacts.dir) : undefined;
        if (sourceFacts && exported && 'why' in exported) {
            sourceFacts.layoutsNote = exported.why;
        }
        const expectationPath = layouts ?? args.layouts
            ?? (exported && 'path' in exported ? exported.path : defaultSchemaPath('swatplus-generated-schema.json'));
        const loaded = loadExpectations(expectationPath);
        if (typeof loaded === 'string') {
            return inputPreflightResult(inputPreflightError('no_expectations', loaded, datasetDir, fileCio));
        }
        return inputPreflightResult(preflightInputs(
            cio.toString('utf-8'),
            name => readDatasetFile(datasetDir, name, listing),
            {
                datasetDir,
                fileCio,
                expectations: loaded.expectations,
                expectationFile: { path: path.resolve(expectationPath), sha256: loaded.sha256 },
                source: sourceFacts,
            },
        ), detail ?? 'summary');
    });

    server.registerTool('run_dataset', {
        title: 'Run SWAT+ against the active dataset',
        description: 'Run the SWAT+ executable with the active dataset as its working '
            + 'directory, and report how it ended. A crash is the interesting case and '
            + 'leads the result: the forrtl line, then the traceback, which names the '
            + 'failing routine and source line when the build was compiled /traceback and '
            + 'linked /INCREMENTAL:NO. It runs only the executable the server was started with (--exe). This is a plain run, not a debug session -- for '
            + 'breakpoints and variables use the fortran-ifx debug tools.',
        inputSchema: {
            dataset: z.string().optional()
                .describe('Dataset directory to run in; defaults to the active dataset'),
            timeout_seconds: z.number().int().positive().max(86400).optional()
                .describe('Give up after this long (default 900)'),
        },
    }, async ({ dataset, timeout_seconds }) => {
        const datasetDir = dataset ?? state.datasetDir;
        if (!datasetDir) {
            return textResult(
                'No dataset to run in. Call select_dataset first, or pass `dataset`, '
                + 'or start this server with --dataset.',
            );
        }
        const problem = describeDatasetProblem(
            datasetDir,
            p => fs.existsSync(p),
            p => fs.statSync(p).isDirectory(),
        );
        if (problem) {
            return textResult(`Cannot run: ${problem}.`);
        }

        // Only the executable the server was started with. Taking a path or
        // arguments from the caller would let any MCP client, an agent
        // included, run an arbitrary program on this machine.
        const exe = args.exe;
        if (!exe) {
            return textResult(
                'No SWAT+ executable to run. Start this server '
                + 'with --exe <path>.',
            );
        }
        if (!fs.existsSync(exe)) {
            return textResult(`Cannot run: the executable ${exe} does not exist.`);
        }

        const timeoutMs = (timeout_seconds ?? 900) * 1000;
        const started = Date.now();
        // Output is captured rather than streamed: this is one tool call that
        // answers when the run is over, and a SWAT+ run prints far more than
        // belongs in a result, so the digest does the choosing.
        const result = spawnSync(exe, [], {
            cwd: datasetDir,
            encoding: 'utf-8',
            timeout: timeoutMs,
            maxBuffer: 64 * 1024 * 1024,
        });
        const outcome: RunOutcome = {
            executable: exe,
            datasetDir,
            exitCode: result.status,
            signal: result.signal,
            timedOut: result.error !== undefined
                && (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT',
            elapsedMs: Date.now() - started,
            stdout: result.stdout ?? '',
            stderr: result.stderr ?? '',
        };
        return textResult(summarizeRun(outcome));
    });

    const transport = new StdioServerTransport();
    server.connect(transport).catch((err: unknown) => {
        process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
        process.exit(1);
    });
}

main();
