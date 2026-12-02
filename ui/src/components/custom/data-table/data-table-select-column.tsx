import { Checkbox } from '@/components/custom/checkbox';
import type { DataTableColumnDef } from '@/lib/data-table';

/**
 * Leading checkbox column: select-all for the current page in the header, one per row.
 * Row checkboxes stop click propagation so toggling one does not trigger the row click.
 * Checkboxes are disabled for rows the table's `enableRowSelection` excludes, and the
 * header one when no row on the page can be selected.
 */
export function selectColumn<TData extends object>(): DataTableColumnDef<TData> {
    return {
        id: 'select',
        size: 28,
        minSize: 28,
        maxSize: 28,
        header: ({ table }) => (
            <Checkbox
                checked={table.getIsAllPageRowsSelected()}
                indeterminate={
                    table.getIsSomePageRowsSelected() &&
                    !table.getIsAllPageRowsSelected()
                }
                disabled={!table.getRowModel().rows.some((row) => row.getCanSelect())}
                onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
                aria-label='Select all'
            />
        ),
        cell: ({ row }) => (
            <Checkbox
                checked={row.getIsSelected()}
                disabled={!row.getCanSelect()}
                onCheckedChange={(value) => row.toggleSelected(!!value)}
                aria-label='Select row'
                onClick={(e) => e.stopPropagation()}
            />
        ),
        enableSorting: false,
        enableHiding: false,
    };
}
