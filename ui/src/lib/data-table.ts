import { isLoadFailure } from '@/lib/api';
import {
    type Column,
    type ColumnDef,
    columnFilteringFeature,
    columnPinningFeature,
    columnSizingFeature,
    columnVisibilityFeature,
    metaHelper,
    type PaginationState,
    type ReactTable,
    type Row,
    rowExpandingFeature,
    rowPaginationFeature,
    rowSelectionFeature,
    rowSortingFeature,
    tableFeatures,
    type Updater,
} from '@tanstack/react-table';

interface DataTableColumnMeta {
    label?: string;
    /** Take the table's spare width: the column gets no width of its own, so `size` does not apply. */
    grow?: boolean;
}

/**
 * Feature set shared by every table rendered through `DataTable`.
 * Covers what the shared header, toolbar, pagination, and pinning helpers call.
 */
export const dataTableFeatures = tableFeatures({
    columnFilteringFeature,
    columnPinningFeature,
    columnSizingFeature,
    columnVisibilityFeature,
    rowExpandingFeature,
    rowPaginationFeature,
    rowSelectionFeature,
    rowSortingFeature,
    columnMeta: metaHelper<DataTableColumnMeta>(),
});

export type DataTableFeatures = typeof dataTableFeatures;
export type DataTableInstance<TData extends object> = ReactTable<
    DataTableFeatures,
    TData
>;
export type DataTableColumn<TData extends object, TValue = unknown> = Column<
    DataTableFeatures,
    TData,
    TValue
>;
export type DataTableColumnDef<TData extends object, TValue = unknown> = ColumnDef<
    DataTableFeatures,
    TData,
    TValue
>;
export type DataTableRow<TData extends object> = Row<DataTableFeatures, TData>;

/**
 * Position of a header or body cell of a possibly pinned column. Pinned cells are sticky and
 * need an opaque background of their own (`bg-table-header`), or scrolled cells show through.
 */
export function getCommonPinningStyles<TData extends object>({
    column,
}: {
    column: DataTableColumn<TData>;
}): React.CSSProperties {
    const isPinned = column.getIsPinned();

    return {
        insetInlineStart:
            isPinned === 'start' ? `${column.getStart('start')}px` : undefined,
        insetInlineEnd: isPinned === 'end' ? `${column.getAfter('end')}px` : undefined,
        opacity: isPinned ? 0.97 : 1,
        position: isPinned ? 'sticky' : 'relative',
        width: column.columnDef.meta?.grow ? undefined : column.getSize(),
        zIndex: isPinned ? 1 : undefined,
    };
}

/**
 * `onPaginationChange` for a server-paginated table whose 1-based `page` and `pageSize`
 * live outside the table (URL search params, parent state). A new page size calls
 * `onPageSizeChange` (callers usually return to page 1); a new page calls `onPageChange`.
 */
export function serverPaginationChange(
    { page, pageSize }: { page: number; pageSize: number },
    {
        onPageChange,
        onPageSizeChange,
    }: {
        onPageChange: (page: number) => void;
        onPageSizeChange: (pageSize: number) => void;
    },
) {
    return (updater: Updater<PaginationState>) => {
        const current = { pageIndex: page - 1, pageSize };
        const next = typeof updater === 'function' ? updater(current) : updater;
        if (next.pageSize !== pageSize) {
            onPageSizeChange(next.pageSize);
        } else if (next.pageIndex + 1 !== page) {
            onPageChange(next.pageIndex + 1);
        }
    };
}

/**
 * DataTable's `error`, `onRetry` and `retrying` props from the query that loads its rows.
 * Only a failed load, or rows that are gone or no longer readable, show (see `isLoadFailure`).
 */
export function tableLoadError(query: {
    data: unknown;
    error: unknown;
    failureReason: unknown;
    refetch: () => unknown;
    isFetching: boolean;
}) {
    const error = query.error ?? query.failureReason;
    return {
        error: isLoadFailure(error, query.data) ? error : null,
        onRetry: () => void query.refetch(),
        retrying: query.isFetching,
    };
}
