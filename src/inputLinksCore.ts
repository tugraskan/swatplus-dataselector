/**
 * Input links: Editor relationships beside Fortran comparisons (vscode-free).
 *
 * Three facts about a link are kept apart, because each can hold alone:
 *
 * - **Editor** -- the SWAT+ Editor's schema relates the column to a file. This
 *   is what navigation and the input checks have always used.
 * - **Fortran** -- SWAT+ compares the value with a name read from a file, at a
 *   cited line of a stated revision. No comparison in the export is missing
 *   evidence; it never makes a link broken.
 * - **Dataset** -- a row of the indexed target holds the value.
 *
 * A comparison in the source is not yet a lookup SWAT+ makes. It counts as a
 * reference only when the name is equal letter for letter, the condition around
 * the comparison is known for this revision and holds for the value, and the row
 * is the one SWAT+ keeps of several with that name. Everything else is a hint.
 *
 * The first two come from the generated schema's `input_links` section, written
 * by `reconcile_links` in `scripts/generate_schema_from_layouts.py`. The third
 * is looked up here.
 */

import type { DatasetModel, EngineRow } from './datasetEngineCore';

export type LinkStatus =
    | 'match' | 'more_in_fortran' | 'different' | 'fortran_only' | 'editor_only'
    | 'not_read' | 'unplaced' | 'special';

/** When SWAT+ makes a comparison, as read in the source of one revision. */
export interface ComparisonCondition {
    when: 'every_row' | 'prefix' | 'not_prefix';
    prefix?: string;
    /** Which of several rows with the same name SWAT+ keeps. */
    takes: 'first' | 'last' | 'all';
    note?: string;
}

export interface LinkTarget {
    file: string;
    /** The index's table for the file; null when it has none. */
    table: string | null;
    /** What the index calls the compared column; null when unknown. */
    column: string | null;
    swat_column?: string;
    editor: boolean;
    /** Without `applies`, when the comparison runs is unknown. */
    fortran: { evidence: string[]; through: string[]; applies?: ComparisonCondition } | null;
}

export interface InputLink {
    status: LinkStatus;
    /** 1-based place on the line; null when the name matches no column read. */
    position: number | null;
    /** A repeating group comes first, so the position depends on the row. */
    position_varies?: boolean;
    column: string | null;
    swat_name: string | null;
    record: string | null;
    read_at: string | null;
    also_read_at?: string[];
    file_pointer?: boolean;
    targets: LinkTarget[];
}

export interface InputLinksFile {
    generated_from?: { swatplus?: {
        describe?: string | null; commit?: string | null; fingerprint?: string | null;
    } };
    input_links?: {
        conditions_reviewed_in?: { commit?: string; fingerprint?: string } | null;
        files?: { [file: string]: InputLink[] };
    };
}

const REVIEW_STATUSES: ReadonlySet<LinkStatus> = new Set<LinkStatus>(
    ['more_in_fortran', 'different', 'fortran_only', 'editor_only']);

const STATUS_NOTES: { [status in LinkStatus]?: string } = {
    more_in_fortran: 'Review: SWAT+ also compares this value with a file the Editor does not link.',
    different: 'Review: the comparisons found name other files than the Editor. '
        + 'One may be missing from this export, so neither side is ruled out.',
    fortran_only: 'Review: SWAT+ compares this value, and the Editor has no link.',
    editor_only: 'No comparison found in this export. That is missing evidence, not a broken link.',
    not_read: 'SWAT+ does not read this column.',
    unplaced: 'The Editor links a column of this name, which SWAT+ does not read under it.',
    special: 'Which target applies depends on the kind of line.',
};

const NULL_VALUES = new Set(['', 'null', 'none', '0']);

function isNullish(value: string | undefined): boolean {
    return value === undefined || NULL_VALUES.has(value.trim().toLowerCase());
}

/** `cal_parms.cal` and `cal-parms.cal` name the same file. */
function fileKey(file: string): string {
    return file.toLowerCase().replace(/_/g, '-');
}

function withoutConditions(link: InputLink): InputLink {
    return {
        ...link,
        targets: link.targets.map(target => target.fortran
            ? { ...target, fortran: { evidence: target.fortran.evidence, through: target.fortran.through } }
            : target),
    };
}

/** Read-only lookups over a schema's `input_links`. Empty when it has none. */
export class InputLinksIndex {
    private files = new Map<string, { file: string; links: InputLink[] }>();
    private revisionText = 'an unstated SWAT+ revision';

    constructor(data: InputLinksFile | null | undefined) {
        const swatplus = data?.generated_from?.swatplus;
        const commit = swatplus?.commit?.slice(0, 10);
        const describe = swatplus?.describe;
        if (describe || commit) {
            this.revisionText = `SWAT+ ${describe ?? commit}`
                + (describe && commit && describe !== commit ? ` (${commit})` : '');
        }
        // Conditions read in one tree say nothing about another.
        const reviewed = data?.input_links?.conditions_reviewed_in;
        const trusted = Boolean(reviewed?.commit && reviewed.fingerprint)
            && reviewed?.commit === swatplus?.commit
            && reviewed?.fingerprint === swatplus?.fingerprint;
        for (const [file, links] of Object.entries(data?.input_links?.files ?? {})) {
            this.files.set(fileKey(file), { file, links: trusted ? links : links.map(withoutConditions) });
        }
    }

    public revision(): string {
        return this.revisionText;
    }

    public citation(): string {
        return `_Fortran comparisons: ${this.revisionText}_`;
    }

    public from(file: string): InputLink[] {
        return this.files.get(fileKey(file))?.links ?? [];
    }

    /** The link of a column as the file's header names it, on its main lines. */
    public forHeader(file: string, column: string): InputLink | undefined {
        const name = column.toLowerCase();
        return this.from(file).find(
            link => link.status !== 'special' && link.column?.toLowerCase() === name);
    }

    /** Like {@link forHeader}, also accepting the Fortran name and any kind of line. */
    public forColumn(file: string, column: string): InputLink | undefined {
        const name = column.toLowerCase();
        return this.forHeader(file, column)
            ?? this.from(file).find(link => link.column?.toLowerCase() === name)
            ?? this.from(file).find(link => link.swat_name?.toLowerCase() === name);
    }

    /** Every link to a table, whichever source knows it. */
    public to(table: string): Array<{ file: string; link: InputLink; target: LinkTarget }> {
        const found = [];
        for (const { file, links } of this.files.values()) {
            for (const link of links) {
                for (const target of link.targets) {
                    if (target.table === table) {
                        found.push({ file, link, target });
                    }
                }
            }
        }
        return found;
    }

    public all(): Array<{ file: string; links: InputLink[] }> {
        return [...this.files.values()];
    }
}

// ---------------------------------------------------------------------------
// What the dataset holds
// ---------------------------------------------------------------------------

function valueOf(row: EngineRow, column: string): string | undefined {
    if (row.values[column] !== undefined) {
        return row.values[column];
    }
    const key = Object.keys(row.values).find(name => name.toLowerCase() === column.toLowerCase());
    return key === undefined ? undefined : row.values[key];
}

/** Every row of a table in file order, those with a repeated name included. */
export function allRows(model: DatasetModel, table: string): EngineRow[] {
    return [...(model.getRepeatedRows?.(table) ?? []), ...model.getRows(table)]
        .sort((a, b) => a.line - b.line);
}

type Applies = 'yes' | 'no' | 'unknown';

/** Whether SWAT+ makes the target's comparison for this value. */
function comparisonApplies(target: LinkTarget, value: string): Applies {
    const condition = target.fortran?.applies;
    if (!condition) {
        return 'unknown';
    }
    if (condition.when === 'every_row') {
        return 'yes';
    }
    if (!condition.prefix) {
        return 'unknown';
    }
    return value.startsWith(condition.prefix) === (condition.when === 'prefix') ? 'yes' : 'no';
}

/** What the index says about one value and one target. */
export type Observation =
    /** Rows with exactly this name; `taken` are those SWAT+ is known to pick. */
    | { state: 'found'; rows: EngineRow[]; taken: EngineRow[]; applies: Applies }
    /** Only rows whose name differs in letter case, which SWAT+ does not match. */
    | { state: 'near'; rows: EngineRow[]; applies: Applies }
    | { state: 'no_row'; applies: Applies }
    /** The target file is not in the index: absent, empty, or not indexed. */
    | { state: 'not_indexed' }
    /** Indexed, but which of its columns is compared is not known there. */
    | { state: 'not_checked' };

function push<K>(map: Map<K, EngineRow[]>, key: K, row: EngineRow): void {
    const same = map.get(key);
    if (same) {
        same.push(row);
    } else {
        map.set(key, [row]);
    }
}

/** A lookup over one target's rows, built once so many values can be asked. */
function observer(model: DatasetModel, target: LinkTarget): (value: string) => Observation {
    const rows = target.table ? allRows(model, target.table) : [];
    if (rows.length === 0) {
        return () => ({ state: 'not_indexed' });
    }
    const column = target.column;
    if (target.fortran && (!column || valueOf(rows[0], column) === undefined)) {
        return () => ({ state: 'not_checked' });
    }
    const exact = new Map<string, EngineRow[]>();
    const anyCase = new Map<string, EngineRow[]>();
    for (const row of rows) {
        // An Editor link resolves by row key, as navigation does.
        const name = ((target.fortran ? valueOf(row, column as string) : row.pk) ?? '').trim();
        push(exact, name, row);
        push(anyCase, name.toLowerCase(), row);
    }
    return raw => {
        const value = raw.trim();
        const applies = comparisonApplies(target, value);
        const same = exact.get(value);
        if (same) {
            const takes = target.fortran?.applies?.takes;
            const taken = applies !== 'yes' ? []
                : takes === 'first' ? same.slice(0, 1)
                    : takes === 'last' ? same.slice(-1)
                        : same;
            return { state: 'found', rows: same, taken, applies };
        }
        const near = anyCase.get(value.toLowerCase());
        return near ? { state: 'near', rows: near, applies } : { state: 'no_row', applies };
    };
}

export function observeTarget(model: DatasetModel, target: LinkTarget, value: string): Observation {
    return observer(model, target)(value);
}

const lineList = (rows: EngineRow[]) => rows.map(row => row.line).join(', ');

/** Rows whose names differ only in letter case, as `hyd1` at line 3. */
export function namedRows(rows: EngineRow[], name: (row: EngineRow) => string = row => row.pk): string {
    const byName = new Map<string, EngineRow[]>();
    rows.forEach(row => push(byName, name(row), row));
    return [...byName].map(([key, same]) =>
        `\`${key}\` at line${same.length > 1 ? 's' : ''} ${lineList(same)}`).join('; ');
}

function describeObservation(observation: Observation, value: string, target: LinkTarget): string {
    if (observation.state === 'not_indexed') {
        return 'file not in the index';
    }
    if (observation.state === 'not_checked') {
        return 'not checked';
    }
    let text: string;
    if (observation.state === 'found') {
        const { rows, taken } = observation;
        text = rows.length === 1
            ? `row \`${value}\` at line ${lineList(rows)}`
            : `${rows.length} rows named \`${value}\`, at lines ${lineList(rows)}`
                + (taken.length === 1 ? ` (SWAT+ takes line ${taken[0].line})` : '');
    } else if (observation.state === 'near') {
        const name = (row: EngineRow) =>
            (target.fortran && target.column ? valueOf(row, target.column) : row.pk)?.trim() ?? '';
        text = `no row \`${value}\`; ${namedRows(observation.rows, name)} differs in letter case, `
            + 'and SWAT+ compares exactly';
    } else {
        text = `no row \`${value}\``;
    }
    return target.fortran && observation.applies === 'no'
        ? `${text}; SWAT+ does not look for \`${value}\` here` : text;
}

/** The rows of targets the Editor does not link, by how the value matches them. */
function unlinkedRows(
    model: DatasetModel, link: InputLink, value: string, state: 'found' | 'near',
): EngineRow[] {
    if (link.status === 'special' || isNullish(value)) {
        return [];
    }
    return link.targets.filter(target => target.fortran && !target.editor).flatMap(target => {
        const seen = observeTarget(model, target, value);
        if (seen.state !== state || seen.applies === 'no') {
            return [];
        }
        // The row SWAT+ keeps comes first.
        const taken = seen.state === 'found' ? seen.taken : [];
        return [...taken, ...seen.rows.filter(row => !taken.includes(row))];
    });
}

/**
 * Rows with exactly this name in targets only the Fortran shows, for navigation.
 * Leaves out a comparison known not to be made for the value, and lines whose
 * kind decides the target: those have their own rules.
 */
export function comparedRows(model: DatasetModel, link: InputLink, value: string): EngineRow[] {
    return unlinkedRows(model, link, value, 'found');
}

/** Like {@link comparedRows}, for names that differ in letter case: a hint, never a match. */
export function nearRows(model: DatasetModel, link: InputLink, value: string): EngineRow[] {
    return unlinkedRows(model, link, value, 'near');
}

/** Rows of a link's own file, when its column can be read from them. */
function sourceRows(model: DatasetModel, file: string, link: InputLink): EngineRow[] {
    if (link.status === 'special' || !link.column
        || (link.record !== 'main' && link.record !== null)) {
        return [];
    }
    const table = model.getTableForFile(file) ?? model.getTableForFile(file.replace(/_/g, '-'))
        ?? model.getTableForFile(file.replace(/-/g, '_'));
    return table ? allRows(model, table) : [];
}

/** One value of a source row beside one row of the table it is compared with. */
export interface IncomingComparison {
    file: string;
    link: InputLink;
    target: LinkTarget;
    /** The row holding the value. */
    row: EngineRow;
    /** The row it matches. */
    targetRow: EngineRow;
    /** Why this is not known to be a reference; undefined when it is one. */
    unconfirmed?: string;
}

export const rowKey = (row: EngineRow): string => `${row.file}:${row.line}`;

/**
 * Every comparison with the rows of a table, by the row it matches. The one
 * place that decides what counts, so references and orphans cannot disagree.
 */
export function comparisonsInto(
    model: DatasetModel, links: InputLinksIndex, table: string,
): Map<string, IncomingComparison[]> {
    const found = new Map<string, IncomingComparison[]>();
    for (const { file, link, target } of links.to(table)) {
        if (!target.fortran) {
            continue;
        }
        const sources = sourceRows(model, file, link);
        if (sources.length === 0) {
            continue;
        }
        const observe = observer(model, target);
        for (const row of sources) {
            const value = valueOf(row, link.column as string);
            if (isNullish(value)) {
                continue;
            }
            const seen = observe(value as string);
            if ((seen.state !== 'found' && seen.state !== 'near') || seen.applies === 'no') {
                continue;
            }
            for (const targetRow of seen.rows) {
                let unconfirmed: string | undefined;
                if (seen.state === 'near') {
                    unconfirmed = `names \`${(value as string).trim()}\`: letter case differs, and SWAT+ compares exactly`;
                } else if (seen.applies === 'unknown') {
                    unconfirmed = 'when SWAT+ makes this comparison is not known';
                } else if (!seen.taken.includes(targetRow)) {
                    unconfirmed = `SWAT+ takes line ${lineList(seen.taken)}, which has the same name`;
                }
                const key = rowKey(targetRow);
                const list = found.get(key) ?? [];
                list.push({ file, link, target, row, targetRow, unconfirmed });
                found.set(key, list);
            }
        }
    }
    return found;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function positionText(link: InputLink): string {
    if (link.position === null) {
        return 'no position';
    }
    return `column ${link.position}${link.position_varies ? ' (varies with a repeating group)' : ''}`;
}

function namesText(link: InputLink): string {
    const header = link.column ? `\`${link.column}\`` : 'not named in the header';
    return link.swat_name ? `${header} / \`${link.swat_name}\`` : header;
}

function conditionText({ applies }: NonNullable<LinkTarget['fortran']>): string {
    if (!applies) {
        return '; when it runs is not known';
    }
    const when = applies.when === 'every_row' ? ''
        : `; only for names ${applies.when === 'prefix' ? '' : 'not '}beginning with \`${applies.prefix}\``;
    return `${when}${applies.note ? `; ${applies.note}` : ''}`;
}

function evidenceText(target: LinkTarget): string {
    if (!target.fortran) {
        return 'no comparison found';
    }
    const through = target.fortran.through.length > 0
        ? ` (through ${target.fortran.through.join(', ')})` : '';
    return `compared with \`${target.swat_column}\` at ${target.fortran.evidence.join(', ')}`
        + `${through}${conditionText(target.fortran)}`;
}

/** The link's columns, targets and evidence, with an extra fact per target. */
function renderLink(link: InputLink, extra?: (target: LinkTarget) => string | undefined): string[] {
    const lines = [`- **${positionText(link)}**: ${namesText(link)}`];
    for (const target of link.targets) {
        const more = extra?.(target);
        lines.push(`  - \`${target.file}\` — Editor: ${target.editor ? 'linked' : 'no link'}`
            + ` · Fortran: ${evidenceText(target)}${more ? ` · Dataset: ${more}` : ''}`);
    }
    const note = STATUS_NOTES[link.status];
    if (note) {
        lines.push(`  - _${note}_`);
    }
    if (link.file_pointer) {
        lines.push('  - _The metadata also lists this column as holding a file name._');
    }
    return lines;
}

export function renderLinkDefinition(link: InputLink): string[] {
    return renderLink(link);
}

/** A link with what the dataset holds for one value (undefined on a header line). */
export function renderLinkForValue(
    model: DatasetModel, link: InputLink, value: string | undefined,
): string[] {
    if (isNullish(value) || link.status === 'special') {
        return renderLink(link);
    }
    const wanted = value as string;
    return renderLink(link, target => describeObservation(
        observeTarget(model, target, wanted), wanted, target));
}

/** Plain text for a `title=` tooltip. */
export function linkTooltip(link: InputLink): string {
    return renderLink(link).map(line => line.replace(/[`*]/g, '').replace(/- _(.*)_$/, '- $1')).join('\n');
}

/** The "Link evidence" section of one row: differences in full, agreement in a line. */
export function describeRowLinks(
    model: DatasetModel, links: InputLinksIndex, file: string, row: EngineRow,
): string[] {
    const differing: string[] = [];
    const agreeing: string[] = [];
    for (const link of links.from(file)) {
        const value = link.column ? valueOf(row, link.column) : undefined;
        if (link.status === 'special' || isNullish(value)
            || (link.record !== 'main' && link.record !== null)) {
            continue;
        }
        const seen = link.status === 'match'
            ? link.targets.map(target => observeTarget(model, target, value as string)) : [];
        if (link.status === 'match' && !seen.some(item => item.state === 'near')) {
            agreeing.push(`\`${link.column}\` (${link.targets
                .flatMap(target => target.fortran?.evidence ?? []).join(', ')})`);
        } else {
            differing.push(...renderLinkForValue(model, link, value));
        }
    }
    if (differing.length === 0 && agreeing.length === 0) {
        return [];
    }
    return [
        '', '## Link evidence', ...differing,
        ...(agreeing.length > 0 ? [`- Editor and Fortran agree: ${agreeing.join(', ')}`] : []),
        links.citation(),
    ];
}

/** Reverse view: the comparisons that match a row, and how each link to its table is known. */
export function describeLinksTo(
    model: DatasetModel, links: InputLinksIndex, table: string, compared: IncomingComparison[],
): string[] {
    const known = links.to(table);
    if (known.length === 0) {
        return [];
    }
    const lines: string[] = [];
    const list = (items: IncomingComparison[], heading: string, note: string) => {
        if (items.length === 0) {
            return;
        }
        lines.push('', `## ${heading} (${items.length})`, `_${note}_`);
        for (const { file, link, target, row, targetRow, unconfirmed } of items) {
            lines.push(`- \`${file}\`:${row.line} — ${link.column} of row \`${row.pk}\` `
                + `(${target.fortran?.evidence.join(', ')})`
                + (unconfirmed ? `, line ${targetRow.line} here: ${unconfirmed}` : ''));
        }
    };
    list(compared.filter(item => !item.unconfirmed), 'Matched by a Fortran comparison only',
        'Not among the Editor references.');
    list(compared.filter(item => item.unconfirmed), 'Possible Fortran matches, not confirmed',
        'Hints only. These do not count as references.');
    // Only files this dataset has: every .con file links to the same few tables.
    const present = known.filter(({ file }) => {
        const source = model.getTableForFile(file);
        return source !== undefined && model.getRows(source).length > 0;
    });
    if (present.length > 0) {
        lines.push('', '## Link evidence');
        for (const { file, link, target } of present) {
            if (link.position === null) {
                lines.push(`- \`${file}\` — ${STATUS_NOTES[link.status]} (\`${link.column}\`)`);
                continue;
            }
            lines.push(`- \`${file}\` ${positionText(link)} ${namesText(link)} — Editor: `
                + `${target.editor ? 'linked' : 'no link'} · Fortran: ${evidenceText(target)}`);
        }
    }
    return lines.length > 0 ? [...lines, links.citation()] : [];
}

export interface ReviewRow {
    file: string;
    position: string;
    column: string;
    swatName: string;
    target: string;
    editor: string;
    fortran: string;
    dataset: string;
}

/** One row per target of every differing link in the files this dataset has. */
export function reviewRows(model: DatasetModel, links: InputLinksIndex): ReviewRow[] {
    const rows: ReviewRow[] = [];
    for (const { file, links: own } of links.all()) {
        for (const link of own.filter(item => REVIEW_STATUSES.has(item.status))) {
            const values = new Map<string, string>();
            for (const row of sourceRows(model, file, link)) {
                const value = valueOf(row, link.column as string);
                if (!isNullish(value)) {
                    values.set((value as string).trim(), value as string);
                }
            }
            if (values.size === 0) {
                continue;
            }
            for (const target of link.targets) {
                const observe = observer(model, target);
                const seen = [...values.values()].map(value => observe(value));
                const judged = seen.filter(o => o.state !== 'not_indexed' && o.state !== 'not_checked');
                // A name SWAT+ looks for elsewhere is no evidence about this target.
                const wanted = target.fortran ? judged.filter(o => o.applies !== 'no') : judged;
                const found = wanted.filter(o => o.state === 'found').length;
                const near = wanted.filter(o => o.state === 'near').length;
                rows.push({
                    file,
                    position: link.position === null ? '-' : String(link.position),
                    column: link.column ?? '-',
                    swatName: link.swat_name ?? '-',
                    target: target.file,
                    editor: target.editor ? 'linked' : 'no link',
                    fortran: evidenceText(target).replace(/`/g, ''),
                    dataset: judged.length === 0
                        ? describeObservation(seen[0], '', target)
                        : wanted.length === 0 ? 'SWAT+ looks for none of these names here'
                            : `${found} of ${wanted.length} names have a row`
                                + (near > 0 ? `; ${near} only in another letter case` : ''),
                });
            }
        }
    }
    return rows;
}
