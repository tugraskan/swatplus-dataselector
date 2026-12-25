import { createHash } from 'crypto';
import * as fs from 'fs';

/**
 * Version 3 keeps every row of a repeated name. Version 2 kept only the last, so
 * a duplicate is missing from it with nothing to show that it was there.
 */
export const CURRENT_INDEX_CACHE_VERSION = 3;

export function isIndexCacheCompatible(
    payloadVersion: unknown,
    expectedVersion: number = CURRENT_INDEX_CACHE_VERSION
): boolean {
    return typeof payloadVersion === 'number' && payloadVersion === expectedVersion;
}

/**
 * Why an index file named by hand cannot be used, or undefined when it can. The
 * JSON `scripts/pandas_indexer.py` writes has no version and holds every row;
 * only the extension's own cache has one.
 */
export function describeIndexProblem(payload: unknown): string | undefined {
    if (!payload || typeof payload !== 'object' || typeof (payload as { tables?: unknown }).tables !== 'object') {
        return 'it is not an index: it has no tables';
    }
    const version = (payload as { version?: unknown }).version;
    if (version === undefined || isIndexCacheCompatible(version)) {
        return undefined;
    }
    return `it is a version ${String(version)} extension cache and this release reads version `
        + `${CURRENT_INDEX_CACHE_VERSION}; older caches lack rows with a repeated name`;
}

/** Where a header line was read, not what it says: a renamed dataset folder changes only these. */
const SCHEMA_LOCATION_KEYS: ReadonlySet<string> = new Set(['header_references', 'header_source']);

/**
 * Which schema this is, by content: the same for a copy elsewhere, another key
 * order or other line endings, and another one when a column, a link, the docs or
 * the SWAT+ revision differ.
 */
export function schemaFingerprint(schema: unknown): string {
    const canonical = JSON.stringify(schema, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.keys(value).sort()
                .filter(key => !SCHEMA_LOCATION_KEYS.has(key))
                .map(key => [key, value[key]]))
            : value);
    return `sha256:${createHash('sha256').update(canonical ?? '').digest('hex')}`;
}

/** {@link schemaFingerprint} of a file as it is now; undefined when it cannot be read. */
export function schemaFileFingerprint(schemaPath: string | null | undefined): string | undefined {
    if (!schemaPath) {
        return undefined;
    }
    try {
        return schemaFingerprint(JSON.parse(fs.readFileSync(schemaPath, 'utf-8')));
    } catch {
        return undefined;
    }
}

/** The schema an extension cache says it was built with; undefined when it does not say. */
export function cachedSchemaFingerprint(payload: unknown): string | undefined {
    const schema = (payload as { schema?: unknown } | null | undefined)?.schema;
    return typeof schema === 'string' && /^sha256:[0-9a-f]{64}$/.test(schema) ? schema : undefined;
}

/** Why a usable index does not go with a schema, or undefined when nothing says so. */
export function describeSchemaMismatch(payload: unknown, fingerprint: string): string | undefined {
    const builtWith = cachedSchemaFingerprint(payload);
    return builtWith && builtWith !== fingerprint
        ? 'it was built with another schema than the one in use, so its rows and columns may not fit '
            + 'the links and docs'
        : undefined;
}
