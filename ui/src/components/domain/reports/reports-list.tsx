import PageHeader from '@/components/base/page-header/page-header';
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
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { queryKeys } from '@/hooks/query';
import { useBulkAction, useBulkDelete } from '@/hooks/use-bulk-action';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { useSearchParamPaging } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { parseAPIError, UserFacingError } from '@/lib/api';
import { truncateText } from '@/lib/dashboard';
import { tableLoadError, type DataTableColumnDef } from '@/lib/data-table';
import { downloadInBackground } from '@/lib/download';
import {
    sortFromUrl,
    sortToOrderBy,
    sortToUrl,
    type SearchState,
} from '@/lib/search-query/search-schema';
import { formatDateTime, pluralize } from '@/lib/utils';
import {
    ArrowsClockwiseIcon,
    DotsThreeIcon,
    DownloadIcon,
    TrashIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components, operations } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
    reportUnavailableMessage,
    toastReportUnavailable,
} from './report-availability';
import { SEARCH_SCHEMA } from './reports-list-search-schema';

type ReportRow = components['schemas']['ReportList'];

type ListQuery = NonNullable<operations['reports_list']['parameters']['query']>;

const DEFAULT_ORDER_BY = '-created_at';

/**
 * `/reports` route: reports index with URL-backed filters (combined shell + table).
 */
export default function ReportsList() {
    useDockPanelTab({ title: 'Reports', icon: 'reports' });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ from: '/_authenticated/reports' });
    const statusFilter = search.status;
    const page = Number(search.reports_page ?? 1) || 1;
    const pageSize = Number(search.reports_pagesize ?? 20) || 20;
    const appliedSearch = search.search ?? '';

    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);
    const { rowSelection, setRowSelection, checkedIds, clearSelection } =
        usePageRowSelection([page, pageSize, appliedSearch, statusFilter]);

    const searchState = useMemo<SearchState>(() => {
        const values: Record<string, string[]> = {};
        if (statusFilter) values.status = [statusFilter];
        return {
            q: appliedSearch || undefined,
            values,
            dates: {},
            sort: sortFromUrl(
                search.reports_sort_field,
                search.reports_sort_direction,
                SEARCH_SCHEMA,
            ),
        };
    }, [
        appliedSearch,
        statusFilter,
        search.reports_sort_field,
        search.reports_sort_direction,
    ]);

    const applySearch = useCallback(
        (state: SearchState) => {
            const sort = sortToUrl(state.sort, SEARCH_SCHEMA);
            router.navigate({
                to: location.pathname as any,
                search: {
                    ...search,
                    reports_page: 1,
                    search: state.q || undefined,
                    status: state.values.status?.[0],
                    reports_sort_field: sort.field,
                    reports_sort_direction: sort.direction,
                } as any,
                replace: true,
            });
        },
        [search, router, location.pathname],
    );

    const { mutateAsync: fetchReport } = useMutation({
        mutationFn: async ({
            id,
            downloadUrl,
        }: {
            id: string;
            downloadUrl: boolean;
        }) => {
            const { data, error, response } = await fetchClient.GET(
                '/reports/{report_id}/',
                {
                    params: {
                        path: { report_id: id },
                        query: {
                            download_url: downloadUrl,
                        },
                    },
                },
            );
            if (error) throw { response, error };
            return data!;
        },
        meta: {
            suppressNotification: true,
        },
    });

    const orderBy = sortToOrderBy(searchState.sort, SEARCH_SCHEMA) ?? DEFAULT_ORDER_BY;

    const listQuery = useMemo((): ListQuery => {
        return Object.fromEntries(
            Object.entries({
                page,
                page_size: pageSize,
                order_by: orderBy,
                search: appliedSearch || undefined,
                status: statusFilter,
            }).filter(([, v]) => v !== undefined),
        ) as ListQuery;
    }, [page, pageSize, orderBy, appliedSearch, statusFilter]);

    const reportsQuery = $api.useQuery('get', '/reports/', {
        params: { query: listQuery },
    });
    const { data: reports, isLoading } = reportsQuery;

    const rows = reports?.results ?? [];

    const totalPages = reports?.total_pages || 1;

    const { goToPage, changePageSize } = useSearchParamPaging('reports');

    const { mutate: retryReports } = useBulkAction(
        async (id) => {
            const { error, response } = await fetchClient.POST(
                '/reports/{report_id}/retry/',
                {
                    params: { path: { report_id: id } },
                },
            );
            if (error) throw { response, error };
        },
        {
            success: (n) => `Retry requested for ${pluralize(n, 'report')}.`,
            partial: (done, failed) =>
                `Retry requested for ${pluralize(done, 'report')}, ${failed} failed.`,
        },
    );

    const deleteReports = useBulkDelete(
        async (id) => {
            const { error, response } = await fetchClient.DELETE(
                '/reports/{report_id}/',
                {
                    params: { path: { report_id: id } },
                },
            );
            if (error) throw { response, error };
        },
        { singular: 'report' },
        {
            meta: { invalidateQueries: [{ queryKey: queryKeys.reports.lists() }] },
        },
    );

    const confirmDelete = useCallback((ids: string | string[]) => {
        const list = Array.isArray(ids) ? ids : [ids];
        setPendingDeleteIds(list);
        setIsDeleteOpen(true);
    }, []);

    const { mutate: downloadReports } = useBulkAction(
        async (id) => {
            const report = await fetchReport({ id, downloadUrl: true });
            if (!report.report_url)
                throw new UserFacingError(reportUnavailableMessage(report));
            downloadInBackground(report.report_url);
        },
        {
            success: (n) => `Downloading ${pluralize(n, 'report')}`,
            partial: (done, failed) =>
                `Downloading ${pluralize(done, 'report')}, ${failed} failed`,
        },
    );

    const columns = useMemo<DataTableColumnDef<ReportRow>[]>(
        () => [
            selectColumn<ReportRow>(),
            {
                accessorKey: 'title',
                id: 'title',
                meta: { label: 'Title' },
                header: 'Title',
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='flex min-w-0 items-center gap-2'>
                            <span className='truncate'>
                                {truncateText(item.title, 50)}
                            </span>
                            <StatusTag
                                status={item.status}
                                detail={item.error_message}
                                side='right'
                            />
                        </div>
                    );
                },
            },
            {
                accessorKey: 'strategy',
                id: 'strategy',
                meta: { label: 'Strategy' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Strategy' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='text-foreground'>
                            {item.strategy_label || item.strategy || 'N/A'}
                        </div>
                    );
                },
            },
            {
                accessorKey: 'anonymized',
                id: 'anonymized',
                meta: { label: 'Anonymized' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Anonymized' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='text-foreground'>
                            {item.anonymized ? 'Yes' : 'No'}
                        </div>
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
                        <div className='w-36'>{formatDateTime(item.created_at)}</div>
                    );
                },
            },
            {
                id: 'actions',
                header: '',
                size: 40,
                minSize: 40,
                maxSize: 40,
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div
                            className='text-right flex justify-end'
                            onClick={(e) => e.stopPropagation()}
                        >
                            {item.id && (
                                <DropdownMenu>
                                    <DropdownMenuTrigger
                                        render={
                                            <Button
                                                variant='ghost'
                                                size='icon-sm'
                                                className='text-muted-foreground hover:text-foreground'
                                                aria-label='Actions'
                                            />
                                        }
                                    >
                                        <DotsThreeIcon
                                            weight='bold'
                                            aria-hidden='true'
                                        />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align='end'>
                                        <DropdownMenuItem
                                            onClick={() => downloadReports([item.id!])}
                                        >
                                            <DownloadIcon weight='bold' />
                                            Download
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                            onClick={() => retryReports([item.id!])}
                                        >
                                            <ArrowsClockwiseIcon weight='bold' />
                                            Retry
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                            variant='destructive'
                                            onClick={() => confirmDelete(item.id!)}
                                        >
                                            <TrashIcon weight='bold' />
                                            Delete
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            )}
                        </div>
                    );
                },
                enableSorting: false,
            },
        ],
        [downloadReports, confirmDelete, retryReports],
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
        onPageChange: goToPage,
        onPageSizeChange: changePageSize,
        enableRowSelection: true,
        pageCount: totalPages,
        rowCount: reports?.count,
    });

    return (
        <div className='w-full h-full space-y-4'>
            <PageHeader title='Reports' description='Manage & View Your Reports' />

            {/* Content Area */}
            <div className='flex flex-col space-y-4 px-4 pb-4'>
                <DataTable
                    table={table}
                    {...tableLoadError(reportsQuery)}
                    showViewOptions
                    isLoading={isLoading}
                    onRowClick={async (row) => {
                        try {
                            const details = await fetchReport({
                                id: row.id!,
                                downloadUrl: false,
                            });
                            if (details.report_url) {
                                window.open(details.report_url, '_blank');
                            } else {
                                toastReportUnavailable(details);
                            }
                        } catch (error) {
                            toast.error((await parseAPIError(error)).detail);
                        }
                    }}
                >
                    <div className='flex min-w-0 flex-1 items-center gap-2'>
                        <SearchInput
                            schema={SEARCH_SCHEMA}
                            value={searchState}
                            onApply={applySearch}
                            placeholder='Search reports...'
                        />
                    </div>
                </DataTable>
            </div>
            <ActionBar
                open={checkedIds.length > 0}
                onOpenChange={(open) => {
                    if (!open) clearSelection();
                }}
            >
                <ActionBarSelection>
                    {pluralize(checkedIds.length, 'report')} selected
                </ActionBarSelection>
                <ActionBarSeparator />
                <ActionBarGroup>
                    <ActionBarItem
                        onClick={() => downloadReports(checkedIds)}
                        disabled={
                            isLoading || rows.length === 0 || checkedIds.length === 0
                        }
                    >
                        <DownloadIcon weight='bold' />
                        Download
                    </ActionBarItem>
                    <ActionBarItem
                        onClick={() => retryReports(checkedIds)}
                        disabled={
                            isLoading || rows.length === 0 || checkedIds.length === 0
                        }
                    >
                        <ArrowsClockwiseIcon weight='bold' />
                        Retry
                    </ActionBarItem>
                    <ActionBarItem
                        onClick={() => confirmDelete(checkedIds)}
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
                onOpenChange={setIsDeleteOpen}
                description={
                    <>
                        Are you sure you want to delete{' '}
                        {pluralize(pendingDeleteIds.length, 'report')}? This action is
                        irreversible.
                    </>
                }
                onConfirm={() => {
                    deleteReports.mutate(pendingDeleteIds);
                    setIsDeleteOpen(false);
                    setPendingDeleteIds([]);
                }}
            />
        </div>
    );
}
