import { SearchInput } from '@/components/base/search-input/search-input';
import { StatusIconTooltip } from '@/components/base/status-icon/status-icon-tooltip';
import {
    ActionBar,
    ActionBarClose,
    ActionBarGroup,
    ActionBarItem,
    ActionBarSelection,
    ActionBarSeparator,
} from '@/components/custom/action-bar';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableColumnHeader } from '@/components/custom/data-table/data-table-column-header';
import { selectColumn } from '@/components/custom/data-table/data-table-select-column';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import {
    type DataTableColumnDef,
    dataTableFeatures,
    serverPaginationChange,
} from '@/lib/data-table';
import type { SearchState } from '@/lib/search-query/search-schema';
import { formatDateTime } from '@/lib/utils';
import { truncateText } from '@/utils/dashboard';
import { ArrowsClockwiseIcon, TrashIcon } from '@phosphor-icons/react';
import type { components } from '@services/openapi/schema';
import { useRouter } from '@tanstack/react-router';
import { useTable } from '@tanstack/react-table';
import { useCallback, useMemo, useState } from 'react';
import { SEARCH_SCHEMA } from './enrichment-list-search-schema';

type EnrichmentRow = components['schemas']['EnrichmentRequestList'];

interface EnrichmentTableProps {
    rows: EnrichmentRow[];
    isLoading: boolean;
    page: number;
    totalPages: number;
    totalCount?: number;
    onPageChange: (page: number) => void;
    pageSize?: number;
    onPageSizeChange?: (size: number) => void;
    searchState: SearchState;
    onSearchApply: (state: SearchState) => void;
    onDelete?: (ids: string[]) => Promise<boolean> | void;
    onRerun?: (ids: string[]) => Promise<boolean> | void;
}

export default function EnrichmentTable({
    rows,
    isLoading,
    page,
    totalPages,
    totalCount,
    onPageChange,
    pageSize = 20,
    onPageSizeChange = () => {},
    searchState,
    onSearchApply,
    onDelete,
    onRerun = () => {},
}: EnrichmentTableProps) {
    const router = useRouter();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);
    const { rowSelection, setRowSelection, checkedIds, clearSelection } =
        usePageRowSelection([page, pageSize, searchState]);

    const statusDetail = useCallback((item: EnrichmentRow) => {
        const msgs: string[] = [];
        if (item.ignored_count && item.ignored_count > 0) {
            msgs.push(
                `Ignored ${item.ignored_count} artifact${item.ignored_count > 1 ? 's' : ''}`,
            );
        }
        const warnCount =
            item.enrichers?.filter((enricher) => enricher.status === 'warning')
                .length || 0;
        if (warnCount > 0) {
            msgs.push(`Warnings in ${warnCount} enricher${warnCount > 1 ? 's' : ''}`);
        }
        const errorCount =
            item.enrichers?.filter((enricher) => enricher.status === 'error').length ||
            0;
        if (errorCount > 0) {
            msgs.push(`Errors in ${errorCount} enricher${errorCount > 1 ? 's' : ''}`);
        }

        return msgs.join(', ');
    }, []);

    const columns = useMemo<DataTableColumnDef<EnrichmentRow>[]>(
        () => [
            selectColumn<EnrichmentRow>(),
            {
                accessorKey: 'title',
                id: 'title',
                meta: { label: 'Title' },
                header: 'Title',
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div
                            className='truncate max-w-xs cursor-pointer'
                            title={item.title}
                            onClick={(event) => {
                                event.stopPropagation();
                                if (item.id) {
                                    router.navigate({
                                        to: '/enrichment/$id',
                                        params: { id: item.id.toString() },
                                    });
                                }
                            }}
                        >
                            <div className='flex items-center gap-2 min-w-0'>
                                <span className='inline-flex items-center flex-shrink-0'>
                                    <StatusIconTooltip
                                        status={item.status}
                                        detail={statusDetail(item)}
                                    />
                                </span>
                                <span className='truncate'>
                                    {truncateText(item.title, 50)}
                                </span>
                            </div>
                        </div>
                    );
                },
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
                        <div className='w-32'>{item.created_by?.username || 'N/A'}</div>
                    );
                },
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
                        <div className='w-40'>{formatDateTime(item.created_at)}</div>
                    );
                },
            },
        ],
        [statusDetail, router],
    );

    const confirmDelete = useCallback(() => {
        if (checkedIds.length === 0) return;
        setPendingDeleteIds(checkedIds);
        setIsDeleteOpen(true);
    }, [checkedIds]);

    const table = useTable({
        features: dataTableFeatures,
        data: rows,
        columns,
        state: {
            rowSelection,
            pagination: {
                pageIndex: page - 1,
                pageSize: pageSize || 20,
            },
        },
        getRowId: (row, index) => String(row.id ?? index),
        onRowSelectionChange: setRowSelection,
        onPaginationChange: serverPaginationChange(
            { page: page, pageSize: pageSize || 20 },
            { onPageChange: onPageChange, onPageSizeChange: onPageSizeChange },
        ),
        enableRowSelection: true,
        manualPagination: true,
        enableSorting: false,
        pageCount: totalPages,
        rowCount: totalCount,
    });

    return (
        <div className='flex flex-col space-y-4'>
            <DataTable table={table} showViewOptions isLoading={isLoading}>
                <div className='flex min-w-0 flex-1 items-center gap-2'>
                    <SearchInput
                        schema={SEARCH_SCHEMA}
                        value={searchState}
                        onApply={onSearchApply}
                        placeholder='Search requests...'
                    />
                </div>
            </DataTable>
            <ActionBar
                open={checkedIds.length > 0}
                onOpenChange={(open) => {
                    if (!open) clearSelection();
                }}
            >
                <ActionBarSelection>
                    {checkedIds.length} request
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
                    <ActionBarItem
                        onClick={async () => {
                            if (await onRerun(checkedIds)) clearSelection();
                        }}
                        disabled={
                            isLoading || rows.length === 0 || checkedIds.length === 0
                        }
                    >
                        <ArrowsClockwiseIcon weight='bold' />
                        Rerun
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
                        Are you sure you want to delete {pendingDeleteIds.length}{' '}
                        request
                        {pendingDeleteIds.length > 1 ? 's' : ''}? This action is
                        irreversible.
                    </>
                }
                onConfirm={async () => {
                    const target = pendingDeleteIds;
                    setPendingDeleteIds([]);
                    if (target.length > 0 && (await onDelete?.(target))) {
                        clearSelection();
                    }
                }}
            />
        </div>
    );
}
