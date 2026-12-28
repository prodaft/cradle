import { parseQueryError } from '@/lib/api';
import {
    FREE_TEXT_SCHEMA,
    type SearchSchema,
    type SearchState,
} from '@/lib/search-query/search-schema';
import {
    paramKey,
    paramsFromSearchState,
    searchStateFromParams,
} from '@/lib/search-query/url-state';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useRef } from 'react';

/**
 * The route declares the params with `pagedSearchParamsShape(schema, prefix)`. Defaults are
 * left out of the URL, every change replaces the history entry, and applying a search or a new
 * page size returns to page 1.
 */
export function useUrlPagedSearch({
    schema = FREE_TEXT_SCHEMA,
    prefix,
    defaultPageSize = 20,
}: { schema?: SearchSchema; prefix?: string; defaultPageSize?: number } = {}) {
    const router = useRouter();
    const pathname = useRouterState({ select: (state) => state.location.pathname });
    const page = useSearch({
        strict: false,
        select: (search) => countParam(search, paramKey(prefix, 'page')) ?? 1,
    });
    const pageSize = useSearch({
        strict: false,
        select: (search) =>
            countParam(search, paramKey(prefix, 'page_size')) ?? defaultPageSize,
    });
    const applied = useSearch({
        strict: false,
        select: (search) => searchStateFromParams(search, schema, prefix),
        structuralSharing: true,
    });

    const update = useCallback(
        (params: Record<string, unknown>) => {
            router.navigate({
                to: pathname as any,
                search: ((prev: any) => ({ ...prev, ...params })) as any,
                replace: true,
            });
        },
        [router, pathname],
    );

    const onPageChange = useCallback(
        (next: number) =>
            update({ [paramKey(prefix, 'page')]: next > 1 ? next : undefined }),
        [update, prefix],
    );

    const onPageSizeChange = useCallback(
        (size: number) =>
            update({
                [paramKey(prefix, 'page')]: undefined,
                [paramKey(prefix, 'page_size')]:
                    size === defaultPageSize ? undefined : size,
            }),
        [update, prefix, defaultPageSize],
    );

    const applySearch = useCallback(
        (state: SearchState) =>
            update({
                [paramKey(prefix, 'page')]: undefined,
                ...paramsFromSearchState(state, schema, prefix),
            }),
        [update, prefix, schema],
    );

    return { page, pageSize, onPageChange, onPageSizeChange, applied, applySearch };
}

/**
 * Leaves a page past the end (an old link or tab, or rows removed since), which the API answers
 * with INVALID_PAGE, or with an empty page where it doesn't count rows: one page back, which is
 * the new last page after a delete, and page 1 if that page is past the end too. Returns whether
 * it is leaving one, for the table to show as loading rather than as an error or empty.
 */
export function useInRangePage(
    page: number,
    onPageChange: (page: number) => void,
    query: { data?: { page?: number; results?: unknown[] }; error: unknown },
) {
    const { error } = query;
    const answered = query.data?.page === page ? query.data : undefined;
    const pastEnd = error
        ? parseQueryError(error).code === 'INVALID_PAGE'
        : answered?.results?.length === 0;
    const outOfRange = page > 1 && pastEnd;
    const inRange = !error && !!answered?.results?.length;
    const steppedToRef = useRef<number | undefined>(undefined);
    useEffect(() => {
        if (inRange) steppedToRef.current = undefined;
    }, [inRange]);
    useEffect(() => {
        if (!outOfRange) return;
        const target = steppedToRef.current === page ? 1 : page - 1;
        steppedToRef.current = target;
        onPageChange(target);
    }, [outOfRange, page, onPageChange]);
    return outOfRange;
}

function countParam(search: Record<string, unknown>, key: string): number | undefined {
    const value = Number(search[key]);
    return Number.isInteger(value) && value > 0 ? value : undefined;
}
