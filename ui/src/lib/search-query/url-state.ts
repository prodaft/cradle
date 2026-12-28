// A table's state as URL params: `page`, `page_size`, `search` for the free text, `<key>` per
// enum/text qualifier (a list for a `multiple` enum given several values), `<key>_from`/`<key>_to`
// (YYYY-MM-DD) per date qualifier, and `sort` (`field` or `-field`, as in the box's `sort:`).
// A page showing several tables at once gives each a prefix (`history_page`, `history_search`…);
// a page with one table, or one per tab, uses the bare names.

import { dateRangeFromUrl } from '@/lib/search-query/dates';
import {
    type DateRange,
    FREE_TEXT_SCHEMA,
    type SearchSchema,
    type SearchState,
    sortFromUrl,
    sortToUrl,
} from '@/lib/search-query/search-schema';
import * as z from 'zod';

export function paramKey(prefix: string | undefined, name: string): string {
    return prefix ? `${prefix}_${name}` : name;
}

function searchKeys(schema: SearchSchema): string[] {
    const keys = ['search'];
    for (const spec of schema.qualifiers ?? []) {
        if (spec.kind === 'date') keys.push(`${spec.key}_from`, `${spec.key}_to`);
        else keys.push(spec.key);
    }
    if (schema.sortFields?.length) keys.push('sort');
    return keys;
}

// The router JSON-parses search values (`depth=3` arrives as 3) and quotes a string that would
// parse as something else. So the route keeps values as parsed, they read back as text, and
// text that reads as a number or boolean is written as one, which keeps the URL unquoted.
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const searchValue = z
    .union([scalar, z.array(scalar)])
    .optional()
    .catch(undefined);

function asText(value: unknown): string | undefined {
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return typeof value === 'string' && value ? value : undefined;
}

function toUrl(value: string): string | number | boolean {
    if (value === 'true' || value === 'false') return value === 'true';
    const number = Number(value);
    return value.trim() !== '' && String(number) === value ? number : value;
}

/**
 * The largest `page_size` any list accepts (some stop at 100); a larger one is answered
 * with PAGE_SIZE_TOO_LARGE.
 */
const MAX_PAGE_SIZE = 200;

/**
 * To spread into a route's `validateSearch`. Every search value takes the same type, so the
 * tabs of one page can spread theirs together even where they share a name (`status`); each
 * table drops values it doesn't know.
 */
export function pagedSearchParamsShape(schema?: SearchSchema, prefix?: string) {
    const count = z.coerce.number().int().positive();
    return {
        [paramKey(prefix, 'page')]: count.optional().catch(undefined),
        [paramKey(prefix, 'page_size')]: count
            .max(MAX_PAGE_SIZE)
            .optional()
            .catch(undefined),
        ...Object.fromEntries(
            (schema ? searchKeys(schema) : []).map((key) => [
                paramKey(prefix, key),
                searchValue,
            ]),
        ),
    };
}

/** The section or tab a page opens at. */
export const tabParam = z.string().optional().catch(undefined);

export const tabSearch = z.object({ tab: tabParam });

export const freeTextTableSearch = z.object(pagedSearchParamsShape(FREE_TEXT_SCHEMA));

/** Enum values the schema doesn't know are dropped, unless it knows none yet (still loading). */
export function searchStateFromParams(
    search: Record<string, unknown>,
    schema: SearchSchema,
    prefix?: string,
): SearchState {
    const str = (key: string) => asText(search[paramKey(prefix, key)]);
    const values: Record<string, string[]> = {};
    const dates: Record<string, DateRange> = {};
    for (const spec of schema.qualifiers ?? []) {
        if (spec.kind === 'date') {
            const range = dateRangeFromUrl(
                str(`${spec.key}_from`),
                str(`${spec.key}_to`),
            );
            if (range) dates[spec.key] = range;
            continue;
        }
        const raw = search[paramKey(prefix, spec.key)];
        let list = [
            ...new Set(
                (Array.isArray(raw) ? raw : [raw])
                    .map(asText)
                    .filter((value) => value !== undefined),
            ),
        ];
        if (spec.kind === 'enum' && spec.values.length)
            list = list.filter((value) => spec.values.some((v) => v.value === value));
        if (!(spec.kind === 'enum' && spec.multiple)) list = list.slice(0, 1);
        if (list.length) values[spec.key] = list;
    }
    return {
        q: str('search')?.trim() || undefined,
        values,
        dates,
        sort: sortFromUrl(str('sort'), schema),
    };
}

/** A param without a value is `undefined`, which clears it from the URL. */
export function paramsFromSearchState(
    state: SearchState,
    schema: SearchSchema,
    prefix?: string,
): Record<string, unknown> {
    const params: Record<string, string | string[] | undefined> = {
        search: state.q || undefined,
    };
    for (const spec of schema.qualifiers ?? []) {
        if (spec.kind === 'date') {
            params[`${spec.key}_from`] = state.dates[spec.key]?.after;
            params[`${spec.key}_to`] = state.dates[spec.key]?.before;
        } else {
            const list = state.values[spec.key]?.filter(Boolean) ?? [];
            params[spec.key] = list.length > 1 ? list : list[0];
        }
    }
    if (schema.sortFields?.length) params.sort = sortToUrl(state.sort);
    return Object.fromEntries(
        Object.entries(params).map(([key, value]) => [
            paramKey(prefix, key),
            Array.isArray(value)
                ? value.map(toUrl)
                : value === undefined
                  ? undefined
                  : toUrl(value),
        ]),
    );
}
