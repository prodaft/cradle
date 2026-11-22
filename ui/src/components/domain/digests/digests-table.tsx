import { StatusIconTooltip } from '@/components/base/status-icon/status-icon-tooltip';
import {
    ActionBar,
    ActionBarClose,
    ActionBarGroup,
    ActionBarItem,
    ActionBarSelection,
    ActionBarSeparator,
} from '@/components/custom/action-bar';
import { AlertDialogAction } from '@/components/custom/alert-dialog';
import { Badge } from '@/components/custom/badge';
import { Checkbox } from '@/components/custom/checkbox';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableColumnHeader } from '@/components/custom/data-table/data-table-column-header';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { dataTableFeatures, type DataTableColumnDef } from '@/lib/data-table';
import { formatDateTime } from '@/lib/utils';
import { getDisplayMessage, parseAPIError } from '@/utils/api';
import { truncateText } from '@/utils/dashboard';
import { TrashIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useRouter } from '@tanstack/react-router';
import { useTable } from '@tanstack/react-table';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

type DigestRow = components['schemas']['BaseDigest'];

interface DigestsTableProps {
    rows: DigestRow[];
    isLoading: boolean;
    page: number;
    totalPages: number;
    totalCount?: number;
    onPageChange: (page: number) => void;
    onRefresh?: () => void;
    pageSize?: number;
    onPageSizeChange?: (size: number) => void;
    toolbar?: ReactNode;
    /** The current list query (page, size, search, filters); changing it clears the selection. */
    selectionKey?: unknown;
}

export default function DigestsTable({
    rows,
    isLoading,
    page,
    totalPages,
    totalCount,
    onPageChange,
    onRefresh,
    pageSize = 10,
    onPageSizeChange = () => {},
    toolbar,
    selectionKey,
}: DigestsTableProps) {
    const router = useRouter();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);
    const [rowSelection, setRowSelection] = usePageRowSelection(selectionKey);

    const checkedIds = useMemo(
        () => Object.keys(rowSelection).filter((key) => rowSelection[key]),
        [rowSelection],
    );

    const paginate = useCallback(
        (pageIndex: number, size: number) => {
            const target = pageIndex + 1;

            if (size !== pageSize) {
                onPageSizeChange(size);
            } else if (target !== page) {
                onPageChange(target);
            }
        },
        [page, pageSize, onPageChange, onPageSizeChange],
    );

    const columns = useMemo<DataTableColumnDef<DigestRow>[]>(
        () => [
            {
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
                        onCheckedChange={(value) =>
                            table.toggleAllPageRowsSelected(!!value)
                        }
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
            },
            {
                accessorKey: 'title',
                id: 'title',
                meta: { label: 'Title' },
                header: 'Title',
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='truncate max-w-xs' title={item.title}>
                            <div className='flex items-center gap-2 min-w-0'>
                                <span className='inline-flex items-center flex-shrink-0'>
                                    <StatusIconTooltip
                                        status={item.status}
                                        detail={(item as any).errorMessage}
                                    />
                                </span>
                                <span className='truncate'>{item.title}</span>
                            </div>
                        </div>
                    );
                },
            },
            {
                accessorKey: 'type',
                id: 'type',
                meta: { label: 'Type' },
                header: 'Type',
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='truncate w-24' title={item.display_name}>
                            {truncateText(item.display_name || '', 24)}
                        </div>
                    );
                },
                enableSorting: false,
            },
            {
                accessorKey: 'created_by',
                id: 'user',
                meta: { label: 'User' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='User' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div
                            className='truncate w-32'
                            title={item.created_by?.username}
                        >
                            {truncateText(item.created_by?.username || '', 16)}
                        </div>
                    );
                },
            },
            {
                accessorKey: 'warnings',
                id: 'warnings',
                meta: { label: 'Warnings' },
                header: 'Warnings',
                cell: ({ row }) => {
                    const item = row.original;
                    const warnings = (item.warnings as any[]) ?? [];
                    return (
                        <div className='w-8'>
                            <Tooltip>
                                <TooltipTrigger render={<Badge variant='secondary' />}>
                                    {warnings.length || 0}
                                </TooltipTrigger>
                                {warnings.length > 0 && (
                                    <TooltipContent
                                        side='bottom'
                                        className='whitespace-pre-line'
                                    >
                                        {warnings.slice(0, 10).join('\n') +
                                            (warnings.length > 10 ? '...' : '')}
                                    </TooltipContent>
                                )}
                            </Tooltip>
                        </div>
                    );
                },
                enableSorting: false,
            },
            {
                accessorKey: 'errors',
                id: 'errors',
                meta: { label: 'Errors' },
                header: 'Errors',
                cell: ({ row }) => {
                    const item = row.original;
                    const errors = (item.errors as any[]) ?? [];
                    return (
                        <div className='w-8'>
                            <Tooltip>
                                <TooltipTrigger
                                    render={
                                        <span className='inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium text-destructive-foreground shadow-sm bg-destructive' />
                                    }
                                >
                                    {errors.length || 0}
                                </TooltipTrigger>
                                {errors.length > 0 && (
                                    <TooltipContent
                                        side='bottom'
                                        className='whitespace-pre-line'
                                    >
                                        {errors.slice(0, 10).join('\n') +
                                            (errors.length > 10 ? '\n...' : '')}
                                    </TooltipContent>
                                )}
                            </Tooltip>
                        </div>
                    );
                },
                enableSorting: false,
            },
            {
                accessorKey: 'created_at',
                id: 'created_at',
                meta: { label: 'Created At' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Created At' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='w-36'>{formatDateTime(item.created_at)}</div>
                    );
                },
            },
        ],
        [],
    );
    const table = useTable({
        features: dataTableFeatures,
        data: rows,
        columns,
        state: {
            rowSelection,
            pagination: {
                pageIndex: page - 1,
                pageSize,
            },
        },
        getRowId: (row, index) => String(row.id ?? index),
        onRowSelectionChange: setRowSelection,
        onPaginationChange: (updater) => {
            const current = {
                pageIndex: page - 1,
                pageSize,
            };
            const next = typeof updater === 'function' ? updater(current) : updater;
            paginate(next.pageIndex, next.pageSize);
        },
        enableRowSelection: true,
        manualPagination: true,
        enableSorting: false,
        pageCount: totalPages,
        rowCount: totalCount,
    });

    const clearSelection = useCallback(() => {
        setRowSelection({});
    }, [setRowSelection]);

    const confirmDelete = useCallback(() => {
        if (checkedIds.length === 0) return;
        setPendingDeleteIds(checkedIds);
        setIsDeleteOpen(true);
    }, [checkedIds]);

    const deleteDigests = async (digestIds: string[]) => {
        try {
            const results = await Promise.allSettled(
                digestIds.map(async (id) => {
                    const { error, response } = await fetchClient.DELETE(
                        '/digests/{digest_id}/',
                        { params: { path: { digest_id: id } } },
                    );
                    if (error) throw { response, error };
                }),
            );

            const successes = results.filter((r) => r.status === 'fulfilled').length;
            const failures = results.filter((r) => r.status === 'rejected').length;

            if (failures === 0) {
                toast.success(
                    `Successfully deleted ${successes} digest${successes > 1 ? 's' : ''}`,
                );
            } else if (successes === 0) {
                const firstRejected = results.find(
                    (r) => r.status === 'rejected',
                ) as PromiseRejectedResult;
                const parsed = await parseAPIError(firstRejected.reason);
                toast.error(getDisplayMessage(parsed));
            } else {
                toast.warning(
                    `Deleted ${successes} digest${successes > 1 ? 's' : ''}, ${failures} failed`,
                );
            }

            clearSelection();
            if (onRefresh) onRefresh();
        } catch (error) {
            const parsed = await parseAPIError(error);
            toast.error(getDisplayMessage(parsed));
        }
    };

    return (
        <>
            <DataTable
                table={table}
                showViewOptions
                isLoading={isLoading}
                onRowClick={(item) =>
                    router.navigate({
                        to: '/digest-data/$id',
                        params: { id: String(item.id) },
                    })
                }
                getRowHref={(item) => `/digest-data/${item.id}`}
            >
                <div className='flex min-w-0 flex-1 items-center gap-2'>{toolbar}</div>
            </DataTable>
            <ActionBar
                open={checkedIds.length > 0}
                onOpenChange={(open) => {
                    if (!open) clearSelection();
                }}
            >
                <ActionBarSelection>
                    {checkedIds.length} digest
                    {checkedIds.length !== 1 ? 's' : ''} selected
                </ActionBarSelection>
                <ActionBarSeparator />
                <ActionBarGroup>
                    <ActionBarItem
                        onClick={confirmDelete}
                        disabled={
                            isLoading || rows.length === 0 || checkedIds.length === 0
                        }
                        className='text-destructive'
                    >
                        <TrashIcon weight='bold' />
                        Delete
                    </ActionBarItem>
                </ActionBarGroup>
                <ActionBarSeparator />
                <ActionBarClose className='px-2 text-sm'>Clear</ActionBarClose>
            </ActionBar>
            <AlertDialog
                open={isDeleteOpen}
                onOpenChange={(open) => {
                    setIsDeleteOpen(open);
                    if (!open) setPendingDeleteIds([]);
                }}
            >
                <AlertDialogContent className='sm:max-w-md'>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Confirm Deletion</AlertDialogTitle>
                        <AlertDialogDescription>
                            Are you sure you want to delete {pendingDeleteIds.length}{' '}
                            digest
                            {pendingDeleteIds.length > 1 ? 's' : ''}?
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel variant='outline' size='sm'>
                            Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                            variant='destructive'
                            size='sm'
                            onClick={() => {
                                if (pendingDeleteIds.length > 0) {
                                    deleteDigests(pendingDeleteIds);
                                    setPendingDeleteIds([]);
                                }
                            }}
                        >
                            Delete
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
