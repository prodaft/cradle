import PageHeader from '@/components/base/page-header/page-header';
import { SearchInput } from '@/components/base/search-input/search-input';
import {
    ActionBar,
    ActionBarClose,
    ActionBarGroup,
    ActionBarItem,
    ActionBarSelection,
    ActionBarSeparator,
} from '@/components/custom/action-bar';
import { Badge } from '@/components/custom/badge';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableColumnHeader } from '@/components/custom/data-table/data-table-column-header';
import { DataTableRowActions } from '@/components/custom/data-table/data-table-row-actions';
import { selectColumn } from '@/components/custom/data-table/data-table-select-column';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { invalidate, queryKeys } from '@/hooks/query';
import { useBulkAction } from '@/hooks/use-bulk-action';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { useSearchParamPaging } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { type DataTableColumnDef, tableLoadError } from '@/lib/data-table';
import { FREE_TEXT_SCHEMA, type SearchState } from '@/lib/search-query/search-schema';
import { pluralize } from '@/lib/utils';
import { CheckCircleIcon, PencilIcon, ProhibitIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { useCallback, useMemo } from 'react';

type EnricherRow = components['schemas']['EnrichmentSubclass'];

const enricherPath = (className: string) => `/manage/enrichment/${className}`;

const setEnabled = (enabled: boolean) => async (className: string) => {
    const { error, response } = await fetchClient.PATCH('/enrichers/{enricher_type}/', {
        params: { path: { enricher_type: className } },
        body: { enabled },
    });
    if (error) throw { response, error };
};

const enrichers = (count: number) => pluralize(count, 'enricher');

const refreshEnrichers = {
    meta: {
        invalidateQueries: invalidate(
            queryKeys.enrichment.enrichers.list(),
            queryKeys.enrichment.enrichers.details(),
        ),
    },
};

export default function ManageEnrichmentList() {
    useDockPanelTab({ title: 'Enrichment', icon: 'manage-enrichment' });
    const router = useRouter();
    const pathname = useRouterState({ select: (state) => state.location.pathname });
    const search = useSearch({ strict: false }) as any;
    const page = Number(search?.enrichers_page ?? 1) || 1;
    const pageSize = Number(search?.enrichers_pagesize ?? 20) || 20;
    const applied = ((search?.enrichers_search ?? '') as string).trim();
    const { goToPage, changePageSize } = useSearchParamPaging('enrichers');
    const { rowSelection, setRowSelection, clearSelection } = usePageRowSelection([
        page,
        pageSize,
        applied,
    ]);

    const enrichersQuery = $api.useQuery('get', '/enrichers/', {
        params: {
            query: {
                page,
                page_size: pageSize,
                ...(applied ? { search: applied } : {}),
            },
        },
    });
    const { data: enrichersPage, isPending } = enrichersQuery;
    const rows = useMemo(() => enrichersPage?.results ?? [], [enrichersPage]);
    const selected = useMemo(
        () => rows.filter((row) => rowSelection[row.class_name]),
        [rows, rowSelection],
    );
    // One toggle: it enables while any selected row is disabled, and disables once all are enabled.
    // Only the rows it changes are sent.
    const toEnable = selected
        .filter((row) => !row.enabled)
        .map((row) => row.class_name);
    const enabling = toEnable.length > 0;

    const { mutate: enable } = useBulkAction(
        setEnabled(true),
        {
            success: (n) => `Enabled ${enrichers(n)}`,
            partial: (done, failed) => `Enabled ${enrichers(done)}, ${failed} failed`,
        },
        refreshEnrichers,
    );
    const { mutate: disable } = useBulkAction(
        setEnabled(false),
        {
            success: (n) => `Disabled ${enrichers(n)}`,
            partial: (done, failed) => `Disabled ${enrichers(done)}, ${failed} failed`,
        },
        refreshEnrichers,
    );

    const openSettings = useCallback(
        (className: string) => router.navigate({ to: enricherPath(className) as any }),
        [router],
    );

    const columns = useMemo<DataTableColumnDef<EnricherRow>[]>(
        () => [
            selectColumn<EnricherRow>(),
            {
                accessorKey: 'name',
                id: 'name',
                meta: { label: 'Enricher' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Enricher' />
                ),
                cell: ({ row }) => (
                    <div className='font-medium'>{row.original.name}</div>
                ),
            },
            {
                accessorKey: 'enabled',
                id: 'enabled',
                meta: { label: 'Status' },
                header: 'Status',
                cell: ({ row }) => (
                    <Badge variant={row.original.enabled ? 'default' : 'outline'}>
                        {row.original.enabled ? 'Enabled' : 'Disabled'}
                    </Badge>
                ),
            },
            {
                accessorKey: 'for_eclass_subtypes',
                id: 'for_eclass_subtypes',
                meta: { label: 'Entry Classes' },
                header: 'Entry Classes',
                cell: ({ row }) => (
                    <div className='text-muted-foreground max-w-md truncate'>
                        {row.original.for_eclass_subtypes.join(', ') || '-'}
                    </div>
                ),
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
                        <DataTableRowActions>
                            <DropdownMenuItem
                                onClick={() => openSettings(item.class_name)}
                            >
                                <PencilIcon weight='bold' />
                                Edit
                            </DropdownMenuItem>
                            {item.enabled ? (
                                <DropdownMenuItem
                                    onClick={() => disable([item.class_name])}
                                >
                                    <ProhibitIcon weight='bold' />
                                    Disable
                                </DropdownMenuItem>
                            ) : (
                                <DropdownMenuItem
                                    onClick={() => enable([item.class_name])}
                                >
                                    <CheckCircleIcon weight='bold' />
                                    Enable
                                </DropdownMenuItem>
                            )}
                        </DataTableRowActions>
                    );
                },
                enableHiding: false,
            },
        ],
        [openSettings, enable, disable],
    );

    const table = useServerTable({
        data: rows,
        columns,
        state: { rowSelection },
        getRowId: (row) => row.class_name,
        onRowSelectionChange: setRowSelection,
        page,
        pageSize,
        onPageChange: goToPage,
        onPageSizeChange: changePageSize,
        pageCount: enrichersPage?.total_pages ?? 1,
        rowCount: enrichersPage?.count,
    });

    const searchState = useMemo<SearchState>(
        () => ({ q: applied || undefined, values: {}, dates: {} }),
        [applied],
    );

    return (
        <div className='w-full h-full'>
            <div className='w-full h-full flex flex-col space-y-4'>
                <PageHeader
                    title='Enrichment'
                    description='Sources that look up more about an artifact'
                />
                <div className='px-4 flex-1 flex flex-col'>
                    <div className='flex-1 space-y-4'>
                        <DataTable
                            table={table}
                            {...tableLoadError(enrichersQuery)}
                            showViewOptions
                            isLoading={isPending}
                            emptyMessage={
                                applied
                                    ? 'No enrichers match your search'
                                    : 'No enrichers found'
                            }
                            onRowClick={(item) => openSettings(item.class_name)}
                            getRowHref={(item) => enricherPath(item.class_name)}
                        >
                            <SearchInput
                                schema={FREE_TEXT_SCHEMA}
                                value={searchState}
                                onApply={(state) =>
                                    router.navigate({
                                        to: pathname as any,
                                        search: ((prev: any) => ({
                                            ...prev,
                                            enrichers_page: 1,
                                            enrichers_search: state.q || undefined,
                                        })) as any,
                                        replace: true,
                                    })
                                }
                                placeholder='Search enrichers...'
                            />
                        </DataTable>
                    </div>
                </div>
            </div>
            <ActionBar
                open={selected.length > 0}
                onOpenChange={(open) => {
                    if (!open) clearSelection();
                }}
            >
                <ActionBarSelection>
                    {enrichers(selected.length)} selected
                </ActionBarSelection>
                <ActionBarSeparator />
                <ActionBarGroup>
                    {enabling ? (
                        <ActionBarItem onClick={() => enable(toEnable)}>
                            <CheckCircleIcon weight='bold' />
                            Enable
                        </ActionBarItem>
                    ) : (
                        <ActionBarItem
                            onClick={() =>
                                disable(selected.map((row) => row.class_name))
                            }
                        >
                            <ProhibitIcon weight='bold' />
                            Disable
                        </ActionBarItem>
                    )}
                </ActionBarGroup>
                <ActionBarSeparator />
                <ActionBarClose className='px-2 text-sm' onClick={clearSelection}>
                    Clear
                </ActionBarClose>
            </ActionBar>
        </div>
    );
}
