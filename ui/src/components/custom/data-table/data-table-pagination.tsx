import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useRef } from 'react';

import { SelectContent } from '@/components/custom/select';
import { Button } from '@/components/ui/button';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { DataTableInstance } from '@/lib/data-table';
import { cn, pluralize } from '@/lib/utils';

interface DataTablePaginationProps<
    TData extends object,
> extends React.ComponentProps<'div'> {
    table: DataTableInstance<TData>;
    pageSizeOptions?: number[];
    disabled?: boolean;
}

/** Keeps a shorter page from leaving the reader below the table, among whatever follows it. */
function revealTableTop(pagination: HTMLElement | null) {
    const table = pagination?.closest<HTMLElement>('[data-slot="data-table"]');
    let scroller = table?.parentElement;
    while (
        scroller &&
        !(
            /auto|scroll/.test(getComputedStyle(scroller).overflowY) &&
            scroller.scrollHeight > scroller.clientHeight + 1
        )
    ) {
        scroller = scroller.parentElement;
    }
    if (!table || !scroller) return;
    const visibleTop =
        scroller.getBoundingClientRect().top +
        (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
    const offset = table.getBoundingClientRect().top - visibleTop;
    if (offset < 0) scroller.scrollTop += offset;
}

export function DataTablePagination<TData extends object>({
    table,
    pageSizeOptions = [10, 20, 30, 40, 50],
    disabled = false,
    className,
    ...props
}: DataTablePaginationProps<TData>) {
    const rootRef = useRef<HTMLDivElement>(null);
    const turn = (change: () => void) => {
        revealTableTop(rootRef.current);
        change();
    };
    const selectedCount = table.getFilteredSelectedRowModel().rows.length;
    const { pageIndex, pageSize } = table.state.pagination;
    // Only server-paginated tables that pass `rowCount` know their total.
    const totalRows = table.options.rowCount;
    let rangeLabel: string | null = null;
    if (totalRows !== undefined) {
        const firstRow = Math.min(pageIndex * pageSize + 1, totalRows);
        const lastRow = Math.min((pageIndex + 1) * pageSize, totalRows);
        rangeLabel = totalRows
            ? `${firstRow.toLocaleString()}–${lastRow.toLocaleString()} of ${totalRows.toLocaleString()}`
            : '0 of 0';
    }
    return (
        <div
            className={cn(
                'flex flex-wrap items-center justify-between gap-2 p-1',
                className,
            )}
            {...props}
            ref={rootRef}
        >
            <p className='text-sm text-muted-foreground tabular-nums'>
                {rangeLabel}
                {rangeLabel && selectedCount > 0 ? ' · ' : null}
                {selectedCount > 0
                    ? `${selectedCount} of ${pluralize(table.getFilteredRowModel().rows.length, 'row')} selected`
                    : null}
            </p>
            <div className='flex items-center gap-2'>
                <Select
                    value={`${pageSize}`}
                    onValueChange={(value) => {
                        if (value === null) return;
                        turn(() => table.setPageSize(Number(value)));
                    }}
                    disabled={disabled}
                >
                    <SelectTrigger size='sm' aria-label='Rows per page'>
                        <SelectValue placeholder={pageSize} />
                    </SelectTrigger>
                    <SelectContent side='top'>
                        {pageSizeOptions.map((size) => (
                            <SelectItem key={size} value={`${size}`}>
                                {size}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Button
                    aria-label='First page'
                    variant='outline'
                    size='icon-sm'
                    onClick={() => turn(() => table.setPageIndex(0))}
                    disabled={disabled || !table.getCanPreviousPage()}
                >
                    <ChevronsLeft />
                </Button>
                <Button
                    aria-label='Previous page'
                    variant='outline'
                    size='icon-sm'
                    onClick={() => turn(() => table.previousPage())}
                    disabled={disabled || !table.getCanPreviousPage()}
                >
                    <ChevronLeft />
                </Button>
                <span className='whitespace-nowrap text-sm text-muted-foreground tabular-nums'>
                    Page {(pageIndex + 1).toLocaleString()} of{' '}
                    {table.getPageCount().toLocaleString()}
                </span>
                <Button
                    aria-label='Next page'
                    variant='outline'
                    size='icon-sm'
                    onClick={() => turn(() => table.nextPage())}
                    disabled={disabled || !table.getCanNextPage()}
                >
                    <ChevronRight />
                </Button>
                <Button
                    aria-label='Last page'
                    variant='outline'
                    size='icon-sm'
                    onClick={() =>
                        turn(() => table.setPageIndex(table.getPageCount() - 1))
                    }
                    disabled={disabled || !table.getCanNextPage()}
                >
                    <ChevronsRight />
                </Button>
            </div>
        </div>
    );
}
