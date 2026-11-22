import type { PaginationState } from '@tanstack/react-table';
import { useCallback, useMemo, useState } from 'react';

import { serverPaginationChange } from '@/lib/data-table';
import { EMPTY_SEARCH_STATE, type SearchState } from '@/lib/search-query/search-schema';

/**
 * Page, page size and applied search for a server-paginated table kept in component state.
 * Applying a search or changing the page size returns to page 1.
 */
export function usePagedSearch() {
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [applied, setApplied] = useState<SearchState>(EMPTY_SEARCH_STATE);

    const applySearch = useCallback((state: SearchState) => {
        setApplied(state);
        setPage(1);
    }, []);
    const pagination = useMemo<PaginationState>(
        () => ({ pageIndex: page - 1, pageSize }),
        [page, pageSize],
    );
    const onPaginationChange = useMemo(
        () =>
            serverPaginationChange(
                { page, pageSize },
                {
                    onPageChange: setPage,
                    onPageSizeChange: (size) => {
                        setPageSize(size);
                        setPage(1);
                    },
                },
            ),
        [page, pageSize],
    );

    return { page, pageSize, pagination, onPaginationChange, applied, applySearch };
}
