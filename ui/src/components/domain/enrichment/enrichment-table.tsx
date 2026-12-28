import { DateTime } from '@/components/base/date-time/date-time';
import { SearchInput } from '@/components/base/search-input/search-input';
import { StatusTag } from '@/components/base/status-icon/status-tag';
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
import { useServerTable } from '@/hooks/use-server-table';
import { truncateText } from '@/lib/dashboard';
import { type DataTableColumnDef, type tableLoadError } from '@/lib/data-table';
import type { SearchState } from '@/lib/search-query/search-schema';
import { pluralize } from '@/lib/utils';
import { ArrowsClockwiseIcon, TrashIcon } from '@phosphor-icons/react';
import type { components } from '@services/openapi/schema';
import { useRouter } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { SEARCH_SCHEMA } from './enrichment-list-search-schema';

type EnrichmentRow = components['schemas']['EnrichmentRequestList'];

interface EnrichmentTableProps {
    rows: EnrichmentRow[];
    isLoading: boolean;
    /** From `tableLoadError`, so a failed load is not shown as an empty list. */
    loadError?: ReturnType<typeof tableLoadError>;
    page: number;
    totalPages: number;
    totalCount?: number;
    onPageChange: (page: number) => void;
    pageSize?: number;
    onPageSizeChange?: (size: number) => void;
    searchState: SearchState;
    onSearchApply: (state: SearchState) => void;
    onDelete?: (ids: string[]) => void;
    onRerun?: (ids: string[]) => void;
}

export default function EnrichmentTable({
    rows,
    isLoading,
    loadError,
    page,
    totalPages,
    totalCount,
    onPageChange,
    pageSize = 20,
    onPageSizeChange = () => {},
    searchState,
    onSearchApply,
    onDelete,
    onRerun,
}: EnrichmentTableProps) {
    const router = useRouter();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);
    const { rowSelection, setRowSelection, checkedIds, clearSelection } =
        usePageRowSelection([page, pageSize, searchState]);

    const statusDetail = useCallback((item: EnrichmentRow) => {
        const msgs: string[] = [];
        if (item.ignored_count && item.ignored_count > 0) {
            msgs.push(`Ignored ${pluralize(item.ignored_count, 'artifact')}`);
        }
        const warnCount =
            item.enrichers?.filter((enricher) => enricher.status === 'warning')
                .length || 0;
        if (warnCount > 0) {
            msgs.push(`Warnings in ${pluralize(warnCount, 'enricher')}`);
        }
        const errorCount =
            item.enrichers?.filter((enricher) => enricher.status === 'error').length ||
            0;
        if (errorCount > 0) {
            msgs.push(`Errors in ${pluralize(errorCount, 'enricher')}`);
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
                            className='flex max-w-xs min-w-0 cursor-pointer items-center gap-2'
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
                            <span className='truncate'>
                                {truncateText(item.title, 50)}
                            </span>
                            <StatusTag
                                status={item.status}
                                detail={statusDetail(item)}
                            />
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
                        <div className='w-40'>
                            <DateTime value={item.created_at} />
                        </div>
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

    const table = useServerTable({
        data: rows,
        columns,
        state: {
            rowSelection,
        },
        getRowId: (row, index) => String(row.id ?? index),
        onRowSelectionChange: setRowSelection,
        page,
        pageSize: pageSize || 20,
        onPageChange,
        onPageSizeChange,
        enableRowSelection: true,
        pageCount: totalPages,
        rowCount: totalCount,
    });

    return (
        <div className='flex flex-col space-y-4'>
            <DataTable
                table={table}
                {...loadError}
                showViewOptions
                isLoading={isLoading}
            >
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
                    {pluralize(checkedIds.length, 'request')} selected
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
                        onClick={() => onRerun?.(checkedIds)}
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
                        Are you sure you want to delete{' '}
                        {pluralize(pendingDeleteIds.length, 'request')}? This action is
                        irreversible.
                    </>
                }
                onConfirm={() => {
                    const target = pendingDeleteIds;
                    setPendingDeleteIds([]);
                    if (target.length > 0) onDelete?.(target);
                }}
            />
        </div>
    );
}
