import { TooltipHint } from '@/components/custom/tooltip';
import EnrichmentRequestDialog from '@/components/domain/enrichment/dialogs/enrichment-request-dialog';
import OfflineIndicator from '@/components/feedback/offline-indicator';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Button } from '@/components/ui/button';
import { invalidate, queryKeys } from '@/hooks/query';
import { useBulkAction, useBulkDelete } from '@/hooks/use-bulk-action';
import { useInRangePage, useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { tableLoadError } from '@/lib/data-table';
import { dayEndIso, dayStartIso } from '@/lib/search-query/dates';
import { sortToOrderBy } from '@/lib/search-query/search-schema';
import { cn, pluralize } from '@/lib/utils';
import { $api, fetchClient } from '@services/openapi/client';
import type { operations } from '@services/openapi/schema';
import { Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SEARCH_SCHEMA } from './enrichment-list-search-schema';
import EnrichmentTable from './enrichment-table';

type ListQuery = NonNullable<operations['enrichments_list']['parameters']['query']>;

const DEFAULT_ORDER_BY = '-created_at';

export interface EnrichmentListProps {
    hidePageHeader?: boolean;
    entryId?: number;
}

export default function EnrichmentList({
    hidePageHeader = false,
    entryId,
}: EnrichmentListProps = {}) {
    useDockPanelTab({ title: 'Enrichment', icon: 'enrichment' }, !hidePageHeader);
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const {
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        applied: searchState,
        applySearch,
    } = useUrlPagedSearch({ schema: SEARCH_SCHEMA });

    const listQuery = useMemo((): ListQuery => {
        const { q, values, dates, sort } = searchState;
        return Object.fromEntries(
            Object.entries({
                page,
                page_size: pageSize,
                title: q,
                user: values.user?.[0],
                status: values.status?.[0],
                created_at_gte: dayStartIso(dates.created?.after),
                created_at_lte: dayEndIso(dates.created?.before),
                order_by: sortToOrderBy(sort, SEARCH_SCHEMA) ?? DEFAULT_ORDER_BY,
                ...(entryId != null ? { entry_id: String(entryId) } : {}),
            }).filter(([, v]) => v !== undefined),
        ) as ListQuery;
    }, [page, pageSize, searchState, entryId]);

    const requestsQuery = $api.useQuery('get', '/enrichments/', {
        params: { query: listQuery },
    });
    const { data: requestsPage, isLoading, isPaused } = requestsQuery;
    const outOfRange = useInRangePage(page, onPageChange, requestsQuery);

    const rows = requestsPage?.results ?? [];
    const totalPages = requestsPage?.total_pages ?? 1;

    const rerunRequests = useBulkAction(
        async (id) => {
            const { error, response } = await fetchClient.POST(
                '/enrichments/{enrichment_id}/restart/',
                { params: { path: { enrichment_id: id } } },
            );
            if (error) throw { response, error };
        },
        {
            success: (n) => `Rerunning ${pluralize(n, 'enrichment request')}`,
            partial: (done, failed) =>
                `Rerunning ${pluralize(done, 'enrichment request')}, ${failed} failed`,
        },
        {
            meta: {
                invalidateQueries: invalidate(queryKeys.enrichment.requests.lists()),
            },
        },
    );

    const deleteRequests = useBulkDelete(
        async (id) => {
            const { error, response } = await fetchClient.DELETE(
                '/enrichments/{enrichment_id}/',
                { params: { path: { enrichment_id: id } } },
            );
            if (error) throw { response, error };
        },
        { singular: 'enrichment request' },
        {
            meta: {
                invalidateQueries: invalidate(queryKeys.enrichment.requests.lists()),
            },
        },
    );

    return (
        <div className='w-full h-full'>
            {!hidePageHeader && (
                <div className='flex flex-wrap items-end justify-between gap-2 px-4 pt-4'>
                    <div className='space-y-1'>
                        <h2 className='text-2xl font-bold tracking-tight'>
                            Enrichment
                        </h2>
                        <p className='text-muted-foreground'>
                            Browse & Manage Enrichment Requests
                        </p>
                    </div>
                    <div className='flex gap-2'>
                        <TooltipHint
                            label='Create a new enrichment request'
                            shortcut='Ctrl+E'
                        >
                            <Button
                                onClick={() => setIsCreateOpen(true)}
                                variant='default'
                            >
                                <Sparkles />
                                New Request
                            </Button>
                        </TooltipHint>
                    </div>
                </div>
            )}

            <div className={cn('flex flex-col space-y-4', !hidePageHeader && 'p-4')}>
                {isPaused && <OfflineIndicator />}

                <EnrichmentTable
                    rows={rows}
                    isLoading={isLoading || outOfRange}
                    loadError={outOfRange ? undefined : tableLoadError(requestsQuery)}
                    page={page}
                    totalPages={totalPages}
                    totalCount={requestsPage?.count}
                    onPageChange={onPageChange}
                    pageSize={pageSize}
                    onPageSizeChange={onPageSizeChange}
                    searchState={searchState}
                    onSearchApply={applySearch}
                    onDelete={deleteRequests.mutate}
                    onRerun={rerunRequests.mutate}
                />
            </div>
            {!hidePageHeader && (
                <EnrichmentRequestDialog
                    open={isCreateOpen}
                    onOpenChange={setIsCreateOpen}
                />
            )}
        </div>
    );
}
