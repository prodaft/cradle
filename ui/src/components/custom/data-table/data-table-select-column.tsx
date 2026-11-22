import { Checkbox } from '@/components/custom/checkbox';
import type { DataTableColumnDef } from '@/lib/data-table';

/**
 * Leading checkbox column: select-all for the current page in the header, one per row.
 * Row checkboxes stop click propagation so toggling one does not trigger the row click.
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
                onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
                aria-label='Select all'
            />
        ),
        cell: ({ row }) => (
            <Checkbox
                checked={row.getIsSelected()}
                onCheckedChange={(value) => row.toggleSelected(!!value)}
                aria-label='Select row'
                onClick={(e) => e.stopPropagation()}
            />
        ),
        enableSorting: false,
        enableHiding: false,
    };
}
