import { DateTime } from '@/components/base/date-time/date-time';
import { EntryChip } from '@/components/base/entry-chip/entry-chip';
import { SearchInput } from '@/components/base/search-input/search-input';
import { StatusIcon } from '@/components/base/status-icon/status-icon';
import { Badge } from '@/components/custom/badge';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { DataTable } from '@/components/custom/data-table/data-table';
import LoadError from '@/components/feedback/load-error';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import PageActionsMenu from '@/components/layout/page-actions-menu';
import PageBar from '@/components/layout/page-bar';
import { Card, CardContent } from '@/components/ui/card';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cradleJsonTheme } from '@/config/json-view';
import { invalidate, queryKeys } from '@/hooks/query';
import { useInRangePage, useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { isLoadFailure } from '@/lib/api';
import {
    type DataTableColumnDef,
    type DataTableRow,
    tableLoadError,
} from '@/lib/data-table';
import { FREE_TEXT_SCHEMA } from '@/lib/search-query/search-schema';
import {
    CalendarIcon,
    CaretDownIcon,
    FileTextIcon,
    TrashIcon,
    UserIcon,
    WarningCircleIcon,
    WarningIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { keepPreviousData, useMutation, useQueryClient } from '@tanstack/react-query';
import {
    useParams,
    useRouter,
    useRouterState,
    useSearch,
} from '@tanstack/react-router';
import JsonView from '@uiw/react-json-view';
import upperFirst from 'lodash/upperFirst';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type DigestTab } from './digest-detail-search-schema';

type DigestRelation = components['schemas']['DigestRelation'];
type DigestNote = components['schemas']['DigestNote'];

/** How often a digest that is still being processed is refetched. */
const WORKING_REFETCH_MS = 5000;
const DEFAULT_PAGE_SIZE = 20;

/** "files_downloaded" -> "Files downloaded" */
const summaryLabel = (key: string) => upperFirst(key.replace(/_/g, ' ').trim());

const messageText = (message: unknown) =>
    typeof message === 'string' ? message : JSON.stringify(message);

function MessageList({
    messages,
    kind,
}: {
    messages: unknown[];
    kind: 'warning' | 'error';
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
                    {messages.map((message, index) => (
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
 * DigestDetail - one imported digest: its metadata and summary, the relations and
 * notes it created, and the warnings and errors raised while processing it.
 */
export default function DigestDetail() {
    const params = useParams({ strict: false });
    const id = String((params as { id?: string }).id ?? '');
    const router = useRouter();
    const queryClient = useQueryClient();

    const pathname = useRouterState({ select: (state) => state.location.pathname });
    const tab = useSearch({
        strict: false,
        select: (search) => search.tab as DigestTab | undefined,
    });
    const activeTab = tab ?? 'relations';
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const { applied, applySearch, ...paging } = useUrlPagedSearch();
    // Both tables load for the tab counts.
    const tableQuery = (shown: boolean) =>
        shown
            ? {
                  page: paging.page,
                  page_size: paging.pageSize,
                  ...(applied.q ? { search: applied.q } : {}),
              }
            : { page: 1, page_size: DEFAULT_PAGE_SIZE };
    const showTab = useCallback(
        (next: DigestTab) =>
            router.navigate({
                to: pathname as any,
                search: { tab: next } as any,
                replace: true,
            }),
        [router, pathname],
    );

    const {
        data: digest,
        isLoading,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useQuery(
        'get',
        '/digests/{digest_id}/',
        { params: { path: { digest_id: id } } },
        {
            enabled: !!id,
            refetchInterval: (query) =>
                query.state.data?.status === 'working' &&
                !isLoadFailure(query.state.error, query.state.data)
                    ? WORKING_REFETCH_MS
                    : false,
            meta: {
                showErrorToast: false,
            },
        },
    );
    const isWorking = digest?.status === 'working';
    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, digest);

    const deleteDigest = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.DELETE(
                '/digests/{digest_id}/',
                {
                    params: { path: { digest_id: id } },
                },
            );
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'Digest deleted',
            invalidateQueries: invalidate(queryKeys.digests.lists()),
        },
        onSuccess: () => router.navigate({ to: '/digest-data', replace: true }),
    });

    const previousStatus = useRef(digest?.status);
    useEffect(() => {
        if (previousStatus.current === 'working' && digest?.status !== 'working') {
            queryClient.invalidateQueries({
                queryKey: queryKeys.digests.relations(),
            });
            queryClient.invalidateQueries({
                queryKey: queryKeys.digests.notes(),
            });
        }
        previousStatus.current = digest?.status;
    }, [digest?.status, queryClient]);

    const relationsQuery = $api.useQuery(
        'get',
        '/digests/{digest_id}/relations/',
        {
            params: {
                path: { digest_id: id },
                query: tableQuery(activeTab === 'relations'),
            },
        },
        {
            enabled: !!digest && !failed,
            placeholderData: keepPreviousData,
            refetchInterval: isWorking ? WORKING_REFETCH_MS : false,
        },
    );
    const { data: relationsPage, isFetching: isRelationsFetching } = relationsQuery;

    const notesQuery = $api.useQuery(
        'get',
        '/digests/{digest_id}/notes/',
        {
            params: {
                path: { digest_id: id },
                query: tableQuery(activeTab === 'notes'),
            },
        },
        {
            enabled: !!digest && !failed,
            placeholderData: keepPreviousData,
            refetchInterval: isWorking ? WORKING_REFETCH_MS : false,
        },
    );
    const { data: notesPage, isFetching: isNotesFetching } = notesQuery;
    const outOfRange = useInRangePage(
        paging.page,
        paging.onPageChange,
        activeTab === 'notes' ? notesQuery : relationsQuery,
    );

    const warnings = useMemo(() => (digest?.warnings as unknown[]) ?? [], [digest]);
    const errors = useMemo(() => (digest?.errors as unknown[]) ?? [], [digest]);
    const summary = useMemo(
        () =>
            // Sorted, since the stored JSON does not keep key order.
            Object.entries((digest?.summary as Record<string, unknown>) ?? {})
                .filter(
                    (entry): entry is [string, number | string] =>
                        typeof entry[1] === 'number' || typeof entry[1] === 'string',
                )
                .sort(([a], [b]) => a.localeCompare(b)),
        [digest],
    );
    const relationsCount = relationsPage?.count;
    const notesCount = notesPage?.count;

    useEffect(() => {
        if (tab || relationsCount === undefined || notesCount === undefined) return;
        if (relationsCount > 0) showTab('relations');
        else if (notesCount > 0) showTab('notes');
        else if (errors.length > 0) showTab('errors');
        else if (warnings.length > 0) showTab('warnings');
        else showTab('relations');
    }, [tab, relationsCount, notesCount, errors.length, warnings.length, showTab]);

    useDockPanelTab({ title: digest?.title ?? '', icon: 'digest-data' }, !failed);

    const relationColumns = useMemo<DataTableColumnDef<DigestRelation>[]>(
        () => [
            {
                id: 'src',
                header: 'Source',
                cell: ({ row }) => <EntryChip entry={row.original.src} />,
            },
            {
                id: 'dst',
                header: 'Target',
                cell: ({ row }) => <EntryChip entry={row.original.dst} />,
            },
            {
                id: 'created_at',
                header: 'Created At',
                cell: ({ row }) => (
                    <div className='flex items-center justify-between gap-2 w-40'>
                        <span>
                            <DateTime value={row.original.created_at} />
                        </span>
                        {row.getCanExpand() && (
                            <CaretDownIcon
                                className={`size-4 text-muted-foreground transition-transform flex-shrink-0 ${row.getIsExpanded() ? 'rotate-180' : ''}`}
                            />
                        )}
                    </div>
                ),
            },
        ],
        [],
    );

    const relationsTable = useServerTable({
        data: relationsPage?.results ?? [],
        columns: relationColumns,
        getRowId: (row, index) => row.id ?? String(index),
        getRowCanExpand: (row) =>
            !!row.original.details && Object.keys(row.original.details).length > 0,
        autoResetExpanded: false,
        ...paging,
        pageCount: relationsPage?.total_pages ?? 1,
        rowCount: relationsCount,
    });

    const relationDetails = useCallback(
        (row: DataTableRow<DigestRelation>) => (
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

    const noteColumns = useMemo<DataTableColumnDef<DigestNote>[]>(
        () => [
            {
                id: 'title',
                header: 'Title',
                cell: ({ row }) => (
                    <div className='flex min-w-0 items-center gap-2 max-w-md'>
                        <FileTextIcon
                            size={16}
                            className='text-muted-foreground flex-shrink-0'
                        />
                        <span className='truncate' title={row.original.title}>
                            {row.original.title || 'Untitled'}
                        </span>
                    </div>
                ),
            },
            {
                id: 'description',
                header: 'Description',
                cell: ({ row }) => (
                    <div
                        className='truncate max-w-md text-muted-foreground'
                        title={row.original.description}
                    >
                        {row.original.description}
                    </div>
                ),
            },
            {
                id: 'created_by',
                header: 'Owner',
                cell: ({ row }) => (
                    <div className='truncate w-32'>
                        {row.original.created_by?.username ?? 'N/A'}
                    </div>
                ),
            },
            {
                id: 'created_at',
                header: 'Created At',
                cell: ({ row }) => (
                    <div className='w-36'>
                        <DateTime value={row.original.created_at} />
                    </div>
                ),
            },
        ],
        [],
    );

    const notesTable = useServerTable({
        data: notesPage?.results ?? [],
        columns: noteColumns,
        getRowId: (row, index) => row.id ?? String(index),
        ...paging,
        pageCount: notesPage?.total_pages ?? 1,
        rowCount: notesCount,
    });

    if (failed) {
        return (
            <LoadError
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The digest you are looking for does not exist.'
            />
        );
    }

    if (isLoading || !digest) {
        return (
            <div className='flex h-full w-full items-center justify-center text-foreground'>
                <Spinner className='size-10' />
            </div>
        );
    }

    const entities = digest.entities ?? [];

    return (
        <div className='w-full h-full flex flex-col overflow-auto'>
            <PageBar sticky>
                <PageActionsMenu>
                    <DropdownMenuItem
                        onClick={() => setIsDeleteOpen(true)}
                        variant='destructive'
                    >
                        <TrashIcon weight='bold' />
                        <span className='flex-1'>Delete</span>
                    </DropdownMenuItem>
                </PageActionsMenu>
            </PageBar>
            <div className='w-full border-b border-border px-4 py-4'>
                <h1 className='text-2xl font-bold tracking-tight break-all text-foreground mb-2'>
                    {digest.title}
                </h1>
                <div className='h-px bg-card mb-2' />
                <div className='flex flex-wrap items-center gap-4 text-xs text-muted-foreground'>
                    {digest.status && (
                        <div className='flex items-center gap-1.5'>
                            <StatusIcon status={digest.status} size={16} />
                            <span className='capitalize'>{digest.status}</span>
                            {isWorking && <Spinner className='size-3' />}
                        </div>
                    )}
                    <Badge variant='secondary'>{digest.display_name}</Badge>
                    <div className='flex items-center gap-1.5'>
                        <CalendarIcon size={14} weight='bold' />
                        <span>
                            <DateTime value={digest.created_at} />
                        </span>
                    </div>
                    {digest.created_by && (
                        <div className='flex items-center gap-1.5'>
                            <UserIcon size={14} weight='bold' />
                            <span>{digest.created_by.username}</span>
                        </div>
                    )}
                </div>
            </div>

            <div className='flex flex-col gap-4 p-4'>
                {summary.length > 0 && (
                    <div className='grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5'>
                        {summary.map(([key, value]) => (
                            <Card key={key} className='border-border bg-muted/5 py-3'>
                                <CardContent className='px-4'>
                                    <div className='text-xs text-muted-foreground'>
                                        {summaryLabel(key)}
                                    </div>
                                    <div className='text-xl font-semibold tabular-nums text-foreground'>
                                        {typeof value === 'number'
                                            ? value.toLocaleString()
                                            : value}
                                    </div>
                                </CardContent>
                            </Card>
                        ))}
                    </div>
                )}

                {entities.length > 0 && (
                    <div className='flex flex-wrap items-center gap-2'>
                        <span className='text-sm text-muted-foreground'>Entities:</span>
                        {entities.map((entity) => (
                            <EntryChip key={entity.id} entry={entity} />
                        ))}
                    </div>
                )}

                <Tabs
                    value={activeTab}
                    onValueChange={(value) => showTab(value as DigestTab)}
                >
                    <TabsList>
                        <TabsTrigger value='relations'>
                            Relations
                            {relationsCount !== undefined && ` (${relationsCount})`}
                        </TabsTrigger>
                        <TabsTrigger value='notes'>
                            Notes{notesCount !== undefined && ` (${notesCount})`}
                        </TabsTrigger>
                        <TabsTrigger value='warnings'>
                            Warnings ({warnings.length})
                        </TabsTrigger>
                        <TabsTrigger value='errors'>
                            Errors ({errors.length})
                        </TabsTrigger>
                    </TabsList>
                </Tabs>

                {activeTab === 'relations' && (
                    <div className='flex flex-col gap-2.5'>
                        <SearchInput
                            schema={FREE_TEXT_SCHEMA}
                            value={applied}
                            onApply={applySearch}
                            placeholder='Search relations...'
                            className='w-full min-w-0'
                        />
                        <DataTable
                            table={relationsTable}
                            {...(outOfRange ? {} : tableLoadError(relationsQuery))}
                            density='compact'
                            isLoading={
                                (!relationsPage && isRelationsFetching) || outOfRange
                            }
                            onRowClickRow={(row) => row.toggleExpanded()}
                            interactiveRow={(row) => row.getCanExpand()}
                            renderSubRow={relationDetails}
                            emptyMessage='No relations found.'
                        />
                    </div>
                )}

                {activeTab === 'notes' && (
                    <div className='flex flex-col gap-2.5'>
                        <SearchInput
                            schema={FREE_TEXT_SCHEMA}
                            value={applied}
                            onApply={applySearch}
                            placeholder='Search notes...'
                            className='w-full min-w-0'
                        />
                        <DataTable
                            table={notesTable}
                            {...(outOfRange ? {} : tableLoadError(notesQuery))}
                            density='compact'
                            isLoading={(!notesPage && isNotesFetching) || outOfRange}
                            onRowClick={(note) =>
                                router.navigate({
                                    to: '/notes/$id',
                                    params: { id: String(note.id) },
                                })
                            }
                            getRowHref={(note) => `/notes/${note.id}`}
                            emptyMessage='No notes found.'
                        />
                    </div>
                )}

                {activeTab === 'warnings' && (
                    <MessageList messages={warnings} kind='warning' />
                )}
                {activeTab === 'errors' && (
                    <MessageList messages={errors} kind='error' />
                )}
            </div>
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={setIsDeleteOpen}
                description='Are you sure you want to delete this digest? The notes imported from it are deleted too. This action is irreversible.'
                onConfirm={() => deleteDigest.mutate()}
            />
        </div>
    );
}
