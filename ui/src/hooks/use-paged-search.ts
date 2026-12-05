import { useCallback, useState } from 'react';

import { EMPTY_SEARCH_STATE, type SearchState } from '@/lib/search-query/search-schema';

/**
 * 1-based page and page size for a server-paginated table kept in component state, shaped
 * for `useServerTable`. Changing the page size returns to page 1.
 */
export function usePaging(initialPageSize = 20) {
    const [page, setPage] = useState(1);
    const [pageSize, setSize] = useState(initialPageSize);

    const setPageSize = useCallback((size: number) => {
        setSize(size);
        setPage(1);
    }, []);

    return {
        page,
        pageSize,
        onPageChange: setPage,
        onPageSizeChange: setPageSize,
    };
}

/** `usePaging` plus the applied search. Applying a search returns to page 1. */
export function usePagedSearch(initialPageSize?: number) {
    const paging = usePaging(initialPageSize);
    const { onPageChange } = paging;
    const [applied, setApplied] = useState<SearchState>(EMPTY_SEARCH_STATE);

    const applySearch = useCallback(
        (state: SearchState) => {
            setApplied(state);
            onPageChange(1);
        },
        [onPageChange],
    );

    return { ...paging, applied, applySearch };
}
