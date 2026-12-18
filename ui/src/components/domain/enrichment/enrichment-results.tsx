import { EntryChip } from '@/components/base/entry-chip/entry-chip';
import { SearchInput } from '@/components/base/search-input/search-input';
import { StatusIcon } from '@/components/base/status-icon/status-icon';
import { Badge } from '@/components/custom/badge';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableViewOptions } from '@/components/custom/data-table/data-table-view-options';
import LoadError from '@/components/feedback/load-error';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import PageActionsMenu from '@/components/layout/page-actions-menu';
import PageBar from '@/components/layout/page-bar';
import { Card, CardContent } from '@/components/ui/card';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cradleJsonTheme } from '@/config/json-view';
import { invalidate, queryKeys } from '@/hooks/query';
import { usePagedSearch } from '@/hooks/use-paged-search';
import { useServerTable } from '@/hooks/use-server-table';
import { isLoadFailure, parseQueryError } from '@/lib/api';
import {
    type DataTableColumnDef,
    type DataTableRow,
    tableLoadError,
} from '@/lib/data-table';
import { type SearchSchema } from '@/lib/search-query/search-schema';
import { formatDateTime } from '@/lib/utils';
import {
    ArrowsClockwiseIcon,
    CalendarIcon,
    CaretDownIcon,
    ClockIcon,
    ExportIcon,
    EyeSlashIcon,
    TrashIcon,
    UserIcon,
    WarningCircleIcon,
    WarningIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { keepPreviousData, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { type ColumnVisibilityState } from '@tanstack/react-table';
import JsonView from '@uiw/react-json-view';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

type EnrichmentRelation = components['schemas']['EnrichmentRelation'];
type EnrichmentRequestEnricher = components['schemas']['EnrichmentRequestEnricher'];

type ResultsTab = 'relations' | 'warnings' | 'errors';

interface EnricherMessage {
    enricher: string;
    message: unknown;
}

/** How often a request whose enrichers are still running is refetched. */
const RUNNING_REFETCH_MS = 5000;
/** Largest page the relations endpoint serves; used to fetch everything for an export. */
const EXPORT_PAGE_SIZE = 100;

const isRunning = (status?: string) => status === 'working' || status === 'waiting';

const NO_ENRICHERS: EnrichmentRequestEnricher[] = [];

/** Every enricher's warnings or errors, each tagged with the enricher it came from. */
const messagesOf = (
    enrichers: EnrichmentRequestEnricher[],
    kind: 'warnings' | 'errors',
): EnricherMessage[] =>
    enrichers.flatMap((e) =>
        (e[kind] ?? []).map((message) => ({
            enricher: e.enricher_type ?? '',
            message,
        })),
    );

/** What `enricher:` accepts for an enricher: its display name, lowercased, words joined by `-`. */
const enricherSlug = (enricher: EnrichmentRequestEnricher) =>
    (enricher.display_name || enricher.enricher_type || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

const messageText = (message: unknown) =>
    typeof message === 'string' ? message : JSON.stringify(message);

/** The request's artifact, stored as `{entry_class, name}`. */
const artifactOf = (value: unknown): { subtype: string; name: string } | null => {
    if (!value || typeof value !== 'object') return null;
    const { entry_class, name } = value as { entry_class?: unknown; name?: unknown };
    if (typeof entry_class !== 'string' || typeof name !== 'string') return null;
    return { subtype: entry_class, name };
};

function EnricherMessages({
    messages,
    kind,
    enricherLabel,
}: {
    messages: EnricherMessage[];
    kind: 'warning' | 'error';
    enricherLabel: (type: string) => string;
}) {
    if (messages.length === 0) {
        return (
            <p className='py-8 text-center text-sm text-muted-foreground'>
                No {kind}s.
            </p>
        );
    }
    return (
        <Card className='border-border bg-muted/5 py-0'>
            <CardContent className='p-0'>
                <div className='divide-y divide-border'>
                    {messages.map(({ enricher, message }, index) => (
                        <div
                            key={index}
                            className={`px-4 py-3 flex items-center gap-3 border-l-2 ${kind === 'error' ? 'border-l-destructive' : 'border-l-muted-foreground'}`}
                        >
                            {kind === 'error' ? (
                                <WarningCircleIcon
                                    className='text-destructive flex-shrink-0'
                                    size={16}
                                />
                            ) : (
                                <WarningIcon
                                    className='text-muted-foreground flex-shrink-0'
                                    size={16}
                                />
                            )}
                            <Badge variant='secondary' className='flex-shrink-0'>
                                {enricherLabel(enricher)}
                            </Badge>
                            <span className='flex-1 text-sm text-foreground break-words'>
                                {messageText(message)}
                            </span>
                        </div>
                    ))}
                </div>
            </CardContent>
        </Card>
    );
}

/**
 * EnrichmentResults - one enrichment request: its artifact and status, the relations
 * every enricher created (filterable by enricher), and their warnings and errors.
 */
export default function EnrichmentResults() {
    const params = useParams({ strict: false });
    const id = String((params as { id?: string }).id ?? '');
    const queryClient = useQueryClient();
    const navigate = useNavigate();

    const [tab, setTab] = useState<ResultsTab>('relations');
    const { page, pageSize, onPageChange, onPageSizeChange, applied, applySearch } =
        usePagedSearch();
    const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({});
    const [isExporting, setIsExporting] = useState(false);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);

    const {
        data: request,
        isLoading,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useQuery(
        'get',
        '/enrichments/{enrichment_id}/',
        { params: { path: { enrichment_id: id } } },
        {
            enabled: !!id,
            refetchInterval: (query) =>
                isRunning(query.state.data?.status) &&
                !isLoadFailure(query.state.error, query.state.data)
                    ? RUNNING_REFETCH_MS
                    : false,
            meta: {
                showErrorToast: false,
            },
        },
    );
    const running = isRunning(request?.status);
    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, request);

    const rerun = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.POST(
                '/enrichments/{enrichment_id}/restart/',
                { params: { path: { enrichment_id: id } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'Rerunning the enrichment request',
            invalidateQueries: invalidate(
                queryKeys.enrichment.requests.lists(),
                queryKeys.enrichment.requests.details(),
                queryKeys.enrichment.relations(),
            ),
        },
        onMutate: () => onPageChange(1),
    });

    const deleteRequest = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.DELETE(
                '/enrichments/{enrichment_id}/',
                { params: { path: { enrichment_id: id } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'Enrichment request deleted',
            invalidateQueries: invalidate(queryKeys.enrichment.requests.lists()),
        },
        onSuccess: () => navigate({ to: '/enrichment', replace: true }),
    });

    const previousStatus = useRef(request?.status);
    useEffect(() => {
        if (isRunning(previousStatus.current) && !isRunning(request?.status)) {
            queryClient.invalidateQueries({
                queryKey: queryKeys.enrichment.relations(),
            });
        }
        previousStatus.current = request?.status;
    }, [request?.status, queryClient]);

    const enrichers = request?.enrichers ?? NO_ENRICHERS;

    const searchSchema = useMemo<SearchSchema>(
        () => ({
            qualifiers: [
                {
                    key: 'enricher',
                    description: 'enricher',
                    kind: 'enum',
                    multiple: true,
                    values: enrichers.map((e) => ({
                        value: enricherSlug(e),
                        label: e.display_name,
                    })),
                },
            ],
        }),
        [enrichers],
    );

    const search = applied.q;
    const enricherSlugs = applied.values.enricher;
    const relationsQuery = useMemo(() => {
        const enricherTypes = enrichers
            .filter((e) => enricherSlugs?.includes(enricherSlug(e)))
            .map((e) => e.enricher_type ?? '');
        return {
            ...(enricherTypes.length > 0 ? { enricher: enricherTypes } : {}),
            ...(search ? { search } : {}),
        };
    }, [enrichers, enricherSlugs, search]);

    const relationsPageQuery = $api.useQuery(
        'get',
        '/enrichments/{enrichment_id}/relations/',
        {
            params: {
                path: { enrichment_id: id },
                query: { ...relationsQuery, page, page_size: pageSize },
            },
        },
        {
            enabled: !!request && !failed,
            placeholderData: keepPreviousData,
            refetchInterval: running ? RUNNING_REFETCH_MS : false,
        },
    );
    const { data: relationsPage, isFetching: isRelationsFetching } = relationsPageQuery;

    const enricherLabel = useCallback(
        (type: string) =>
            enrichers.find((e) => e.enricher_type === type)?.display_name || type,
        [enrichers],
    );
    const warnings = useMemo(() => messagesOf(enrichers, 'warnings'), [enrichers]);
    const errors = useMemo(() => messagesOf(enrichers, 'errors'), [enrichers]);

    const artifact = artifactOf(request?.artifact);
    const isIgnored = Array.isArray(request?.ignored) && request.ignored.length > 0;
    const relationsCount = relationsPage?.count;

    useDockPanelTab(
        {
            title: request ? request.title?.trim() || `Request #${id}` : '',
            icon: 'enrichment',
        },
        !failed,
    );

    const columns = useMemo<DataTableColumnDef<EnrichmentRelation>[]>(
        () => [
            {
                id: 'enricher',
                header: 'Enricher',
                meta: { label: 'Enricher' },
                cell: ({ row }) => (
                    <Badge variant='secondary' className='max-w-48 truncate'>
                        {enricherLabel(row.original.enricher ?? '')}
                    </Badge>
                ),
            },
            {
                id: 'src',
                header: 'Source',
                meta: { label: 'Source' },
                cell: ({ row }) => <EntryChip entry={row.original.src} />,
            },
            {
                id: 'dst',
                header: 'Target',
                meta: { label: 'Target' },
                cell: ({ row }) => <EntryChip entry={row.original.dst} />,
            },
            {
                id: 'created_at',
                header: 'Created At',
                meta: { label: 'Created At' },
                cell: ({ row }) => (
                    <span className='whitespace-nowrap'>
                        {formatDateTime(row.original.created_at)}
                    </span>
                ),
            },
            {
                id: 'expand',
                header: '',
                enableHiding: false,
                size: 40,
                cell: ({ row }) =>
                    row.getCanExpand() && (
                        <div className='flex justify-end'>
                            <CaretDownIcon
                                className={`size-4 text-muted-foreground transition-transform flex-shrink-0 ${row.getIsExpanded() ? 'rotate-180' : ''}`}
                            />
                        </div>
                    ),
            },
        ],
        [enricherLabel],
    );

    const table = useServerTable({
        data: relationsPage?.results ?? [],
        columns,
        getRowId: (row, index) => row.id ?? String(index),
        getRowCanExpand: (row) =>
            !!row.original.details && Object.keys(row.original.details).length > 0,
        autoResetExpanded: false,
        state: { columnVisibility },
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        onColumnVisibilityChange: setColumnVisibility,
        pageCount: relationsPage?.total_pages ?? 1,
        rowCount: relationsCount,
    });

    const relationDetails = useCallback(
        (row: DataTableRow<EnrichmentRelation>) => (
            <div className='bg-muted/30 border-t px-4 py-3'>
                <JsonView
                    value={row.original.details as object}
                    collapsed={2}
                    shortenTextAfterLength={0}
                    displayDataTypes={false}
                    displayObjectSize={false}
                    enableClipboard={true}
                    style={{
                        backgroundColor: 'transparent',
                        fontSize: '0.75rem',
                        ...cradleJsonTheme,
                    }}
                />
            </div>
        ),
        [],
    );

    /** Downloads every relation matching the current filters, not just the visible page. */
    const exportResults = async () => {
        setIsExporting(true);
        const toastId = toast.loading('Exporting the enrichment results…');
        try {
            const all: EnrichmentRelation[] = [];
            for (let next = 1, total = 1; next <= total; next++) {
                const { data, error, response } = await fetchClient.GET(
                    '/enrichments/{enrichment_id}/relations/',
                    {
                        params: {
                            path: { enrichment_id: id },
                            query: {
                                ...relationsQuery,
                                page: next,
                                page_size: EXPORT_PAGE_SIZE,
                            },
                        },
                    },
                );
                if (error || !data) throw { response, error };
                all.push(...(data.results ?? []));
                total = data.total_pages ?? 1;
            }

            const formatted = all.map((relation) => ({
                enricher: relation.enricher,
                src: relation.src && {
                    type: relation.src.subtype,
                    name: relation.src.name,
                },
                dst: relation.dst && {
                    type: relation.dst.subtype,
                    name: relation.dst.name,
                },
                details: relation.details ?? {},
                created_at: relation.created_at,
            }));
            const blob = new Blob([JSON.stringify(formatted, null, 2)], {
                type: 'application/json',
            });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `enrichment-results-${id}.json`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            toast.dismiss(toastId);
        } catch (error) {
            toast.error('Could not export the enrichment results.', {
                id: toastId,
                description: parseQueryError(error).detail,
            });
        } finally {
            setIsExporting(false);
        }
    };

    if (failed) {
        return (
            <LoadError
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The enrichment request you are looking for does not exist.'
            />
        );
    }

    if (isLoading || !request) {
        return (
            <div className='flex h-full w-full items-center justify-center text-foreground'>
                <Spinner className='size-10' />
            </div>
        );
    }

    return (
        <div className='w-full h-full flex flex-col overflow-auto'>
            <PageBar sticky>
                <PageActionsMenu>
                    <DropdownMenuItem
                        onClick={exportResults}
                        disabled={!relationsCount || isExporting}
                    >
                        <ExportIcon weight='bold' />
                        <span className='flex-1'>Export</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        onClick={() => rerun.mutate()}
                        disabled={rerun.isPending}
                    >
                        <ArrowsClockwiseIcon weight='bold' />
                        <span className='flex-1'>Rerun</span>
                        {rerun.isPending && <Spinner />}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        onClick={() => setIsDeleteOpen(true)}
                        variant='destructive'
                    >
                        <TrashIcon weight='bold' />
                        <span className='flex-1'>Delete</span>
                    </DropdownMenuItem>
                </PageActionsMenu>
            </PageBar>
            {/* Header */}
            <div className='w-full border-b border-border px-4 py-4'>
                <h1 className='text-2xl font-bold tracking-tight break-all text-foreground mb-2'>
                    {request.title || `Enrichment Request #${id}`}
                </h1>
                <div className='h-px bg-card mb-2' />
                <div className='flex flex-wrap items-center gap-4 text-xs text-muted-foreground'>
                    {request.status && (
                        <div className='flex items-center gap-1.5'>
                            <StatusIcon status={request.status} size={16} />
                            <span className='capitalize'>{request.status}</span>
                            {running && <Spinner className='size-3' />}
                        </div>
                    )}
                    {artifact && (
                        <div className='flex min-w-0 items-center gap-1.5'>
                            <Badge variant='secondary' className='flex-shrink-0'>
                                {artifact.subtype}
                            </Badge>
                            <span
                                className='truncate text-foreground'
                                title={artifact.name}
                            >
                                {artifact.name}
                            </span>
                        </div>
                    )}
                    <div className='flex items-center gap-1.5'>
                        <CalendarIcon size={14} weight='bold' />
                        <span>{formatDateTime(request.created_at)}</span>
                    </div>
                    {request.completed_at && (
                        <div className='flex items-center gap-1.5'>
                            <ClockIcon size={14} weight='bold' />
                            <span>{formatDateTime(request.completed_at)}</span>
                        </div>
                    )}
                    {request.created_by && (
                        <div className='flex items-center gap-1.5'>
                            <UserIcon size={14} weight='bold' />
                            <span>{request.created_by.username}</span>
                        </div>
                    )}
                </div>
            </div>

            <div className='flex flex-col gap-4 p-4'>
                {isIgnored && (
                    <div className='flex items-center gap-2 rounded-md border border-border bg-muted/5 px-4 py-3 text-sm text-muted-foreground'>
                        <EyeSlashIcon size={16} className='flex-shrink-0' />
                        <span>
                            None of the selected enrichers handle
                            {artifact ? ` ${artifact.subtype}` : ' this'} artifacts, so
                            this artifact was ignored.
                        </span>
                    </div>
                )}

                <Tabs
                    value={tab}
                    onValueChange={(value) => setTab(value as ResultsTab)}
                >
                    <TabsList>
                        <TabsTrigger value='relations'>
                            Results
                            {relationsCount !== undefined && ` (${relationsCount})`}
                        </TabsTrigger>
                        <TabsTrigger value='warnings'>
                            Warnings ({warnings.length})
                        </TabsTrigger>
                        <TabsTrigger value='errors'>
                            Errors ({errors.length})
                        </TabsTrigger>
                    </TabsList>
                </Tabs>

                {tab === 'relations' && (
                    <div className='flex flex-col gap-2.5'>
                        <div className='flex items-start gap-2'>
                            <SearchInput
                                schema={searchSchema}
                                value={applied}
                                onApply={applySearch}
                                placeholder='Search results...'
                                className='w-full min-w-0'
                            />
                            <DataTableViewOptions table={table} align='end' />
                        </div>
                        <DataTable
                            table={table}
                            {...tableLoadError(relationsPageQuery)}
                            density='compact'
                            isLoading={!relationsPage && isRelationsFetching}
                            onRowClickRow={(row) => row.toggleExpanded()}
                            interactiveRow={(row) => row.getCanExpand()}
                            renderSubRow={relationDetails}
                            emptyMessage={
                                running ? 'No results yet.' : 'No results found.'
                            }
                        />
                    </div>
                )}

                {tab === 'warnings' && (
                    <EnricherMessages
                        messages={warnings}
                        kind='warning'
                        enricherLabel={enricherLabel}
                    />
                )}
                {tab === 'errors' && (
                    <EnricherMessages
                        messages={errors}
                        kind='error'
                        enricherLabel={enricherLabel}
                    />
                )}
            </div>
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={setIsDeleteOpen}
                description='Are you sure you want to delete this enrichment request? This action is irreversible.'
                onConfirm={() => deleteRequest.mutate()}
            />
        </div>
    );
}
