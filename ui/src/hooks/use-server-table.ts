import { type TableOptions, useTable } from '@tanstack/react-table';

import {
    type DataTableFeatures,
    dataTableFeatures,
    serverPaginationChange,
} from '@/lib/data-table';

type ServerTableOptions<TData extends object> = Omit<
    TableOptions<DataTableFeatures, TData>,
    'features' | 'manualPagination' | 'onPaginationChange' | 'enableSorting'
> & {
    page: number;
    pageSize: number;
    onPageChange: (page: number) => void;
    onPageSizeChange: (pageSize: number) => void;
};

/**
 * `useTable` for a server-paginated `DataTable`: the rows are one page fetched from the
 * API, and the 1-based `page` and `pageSize` live outside the table (URL search params,
 * parent state). A new page size calls `onPageSizeChange` (callers usually return to
 * page 1); a new page calls `onPageChange`. Sorting is off, since only one page is loaded.
 */
export function useServerTable<TData extends object>({
    page,
    pageSize,
    onPageChange,
    onPageSizeChange,
    state,
    ...options
}: ServerTableOptions<TData>) {
    return useTable({
        ...options,
        features: dataTableFeatures,
        state: { ...state, pagination: { pageIndex: page - 1, pageSize } },
        onPaginationChange: serverPaginationChange(
            { page, pageSize },
            { onPageChange, onPageSizeChange },
        ),
        manualPagination: true,
        enableSorting: false,
    });
}
