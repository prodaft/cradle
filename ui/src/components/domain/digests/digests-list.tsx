import { SearchInput } from '@/components/base/search-input/search-input';
import { TooltipHint } from '@/components/custom/tooltip';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Button } from '@/components/ui/button';
import { queryKeys } from '@/hooks/query';
import { useInRangePage, useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { tableLoadError } from '@/lib/data-table';
import { dayEndIso, dayStartIso } from '@/lib/search-query/dates';
import { sortToOrderBy } from '@/lib/search-query/search-schema';
import { $api } from '@services/openapi/client';
import type { operations } from '@services/openapi/schema';
import { useQueryClient } from '@tanstack/react-query';
import { FilePlus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import UploadDigestDialog from './dialogs/upload-digest-dialog';
import { digestsSearchSchema } from './digests-list-search-schema';
import DigestsTable from './digests-table';

type ListQuery = NonNullable<operations['digests_list']['parameters']['query']>;

const DEFAULT_ORDER_BY = '-created_at';

export default function DigestsList() {
    useDockPanelTab({ title: 'Digest data', icon: 'digest-data' });
    const [isUploadOpen, setIsUploadOpen] = useState(false);
    const queryClient = useQueryClient();

    const { data: digestTypes } = $api.useQuery('get', '/digest-types/', undefined, {
        meta: { suppressNotification: true },
    });
    const searchSchema = useMemo(
        () => digestsSearchSchema(digestTypes ?? []),
        [digestTypes],
    );

    const {
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        applied: searchState,
        applySearch,
    } = useUrlPagedSearch({ schema: searchSchema });

    const listQuery = useMemo((): ListQuery => {
        const { q, values, dates, sort } = searchState;
        const entries: Record<string, unknown> = {
            page,
            page_size: pageSize,
            title: q,
            user: values.user?.[0],
            status: values.status?.[0],
            digest_type: values.type?.[0],
            created_at_gte: dayStartIso(dates.created?.after),
            created_at_lte: dayEndIso(dates.created?.before),
            order_by: sortToOrderBy(sort, searchSchema) ?? DEFAULT_ORDER_BY,
        };

        return Object.fromEntries(
            Object.entries(entries).filter(([, v]) => v !== undefined),
        ) as ListQuery;
    }, [page, pageSize, searchState, searchSchema]);

    const digestsQuery = $api.useQuery('get', '/digests/', {
        params: { query: listQuery },
    });
    const { data: digests, isLoading } = digestsQuery;
    const outOfRange = useInRangePage(page, onPageChange, digestsQuery);

    const rows = digests?.results ?? [];
    const totalPages = digests?.total_pages ?? 1;

    const invalidate = useCallback(() => {
        for (const queryKey of queryKeys.digests.all()) {
            queryClient.invalidateQueries({ queryKey });
        }
    }, [queryClient]);

    return (
        <div className='w-full h-full'>
            <div className='flex flex-wrap items-end justify-between gap-2 px-4 pt-4'>
                <div className='space-y-1'>
                    <h2 className='text-2xl font-bold tracking-tight'>Digest Data</h2>
                    <p className='text-muted-foreground'>
                        Browse & Manage Imported Data
                    </p>
                </div>
                <div className='flex gap-2'>
                    <TooltipHint label='Upload a new digest file' shortcut='Ctrl+D'>
                        <Button onClick={() => setIsUploadOpen(true)} variant='default'>
                            <FilePlus />
                            New Digest
                        </Button>
                    </TooltipHint>
                </div>
            </div>

            <div className='flex flex-col space-y-4 p-4'>
                <DigestsTable
                    rows={rows}
                    isLoading={isLoading || outOfRange}
                    loadError={outOfRange ? undefined : tableLoadError(digestsQuery)}
                    page={page}
                    totalPages={totalPages}
                    totalCount={digests?.count}
                    onPageChange={onPageChange}
                    onRefresh={invalidate}
                    pageSize={pageSize}
                    onPageSizeChange={onPageSizeChange}
                    selectionKey={listQuery}
                    toolbar={
                        <SearchInput
                            schema={searchSchema}
                            value={searchState}
                            onApply={applySearch}
                            placeholder='Search digests...'
                        />
                    }
                />
            </div>
            <UploadDigestDialog
                open={isUploadOpen}
                onOpenChange={setIsUploadOpen}
                onUpload={() => {
                    invalidate();
                }}
            />
        </div>
    );
}
