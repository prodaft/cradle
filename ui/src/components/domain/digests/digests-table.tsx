import { DateTime } from '@/components/base/date-time/date-time';
import { StatusTag } from '@/components/base/status-icon/status-tag';
import {
    ActionBar,
    ActionBarClose,
    ActionBarGroup,
    ActionBarItem,
    ActionBarSelection,
    ActionBarSeparator,
} from '@/components/custom/action-bar';
import { Badge } from '@/components/custom/badge';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableColumnHeader } from '@/components/custom/data-table/data-table-column-header';
import { selectColumn } from '@/components/custom/data-table/data-table-select-column';
import { TooltipHint } from '@/components/custom/tooltip';
import { useBulkDelete } from '@/hooks/use-bulk-action';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { useServerTable } from '@/hooks/use-server-table';
import { truncateText } from '@/lib/dashboard';
import { type DataTableColumnDef, type tableLoadError } from '@/lib/data-table';
import { pluralize } from '@/lib/utils';
import { TrashIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useRouter } from '@tanstack/react-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';

type DigestRow = components['schemas']['BaseDigest'];

interface DigestsTableProps {
    rows: DigestRow[];
    isLoading: boolean;
    /** From `tableLoadError`, so a failed load is not shown as an empty list. */
    loadError?: ReturnType<typeof tableLoadError>;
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
    loadError,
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
    const { rowSelection, setRowSelection, checkedIds, clearSelection } =
        usePageRowSelection(selectionKey);

    const columns = useMemo<DataTableColumnDef<DigestRow>[]>(
        () => [
            selectColumn<DigestRow>(),
            {
                accessorKey: 'title',
                id: 'title',
                meta: { label: 'Title' },
                header: 'Title',
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div
                            className='flex max-w-xs min-w-0 items-center gap-2'
                            title={item.title}
                        >
                            <span className='truncate'>{item.title}</span>
                            <StatusTag status={item.status} />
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
                            {truncateText(item.created_by?.username || 'N/A', 16)}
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
                            <TooltipHint
                                label={
                                    warnings.slice(0, 10).join('\n') +
                                    (warnings.length > 10 ? '...' : '')
                                }
                                side='bottom'
                                contentClassName='whitespace-pre-line'
                                disabled={warnings.length === 0}
                            >
                                <Badge variant='secondary'>
                                    {warnings.length || 0}
                                </Badge>
                            </TooltipHint>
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
                            <TooltipHint
                                label={
                                    errors.slice(0, 10).join('\n') +
                                    (errors.length > 10 ? '\n...' : '')
                                }
                                side='bottom'
                                contentClassName='whitespace-pre-line'
                                disabled={errors.length === 0}
                            >
                                <Badge variant='destructive'>
                                    {errors.length || 0}
                                </Badge>
                            </TooltipHint>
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
                        <div className='w-36'>
                            <DateTime value={item.created_at} />
                        </div>
                    );
                },
            },
        ],
        [],
    );
    const table = useServerTable({
        data: rows,
        columns,
        state: {
            rowSelection,
        },
        getRowId: (row, index) => String(row.id ?? index),
        onRowSelectionChange: setRowSelection,
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        enableRowSelection: true,
        pageCount: totalPages,
        rowCount: totalCount,
    });

    const confirmDelete = useCallback(() => {
        if (checkedIds.length === 0) return;
        setPendingDeleteIds(checkedIds);
        setIsDeleteOpen(true);
    }, [checkedIds]);

    const deleteDigests = useBulkDelete(
        async (id) => {
            const { error, response } = await fetchClient.DELETE(
                '/digests/{digest_id}/',
                {
                    params: { path: { digest_id: id } },
                },
            );
            if (error) throw { response, error };
        },
        { singular: 'digest' },
        {
            onSettled: () => onRefresh?.(),
        },
    );

    return (
        <>
            <DataTable
                table={table}
                {...loadError}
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
                    {pluralize(checkedIds.length, 'digest')} selected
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
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={(open) => {
                    setIsDeleteOpen(open);
                    if (!open) setPendingDeleteIds([]);
                }}
                description={
                    <>
                        Are you sure you want to delete{' '}
                        {pluralize(pendingDeleteIds.length, 'digest')}? The notes
                        imported from {pendingDeleteIds.length === 1 ? 'it' : 'them'}{' '}
                        are deleted too. This action is irreversible.
                    </>
                }
                onConfirm={() => {
                    if (pendingDeleteIds.length > 0) {
                        deleteDigests.mutate(pendingDeleteIds);
                        setPendingDeleteIds([]);
                    }
                }}
            />
        </>
    );
}
