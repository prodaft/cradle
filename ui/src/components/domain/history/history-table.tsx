import { DateTime } from '@/components/base/date-time/date-time';
import { SearchInput } from '@/components/base/search-input/search-input';
import TableSkeleton from '@/components/base/table-skeleton/table-skeleton';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableViewOptions } from '@/components/custom/data-table/data-table-view-options';
import OfflineIndicator from '@/components/feedback/offline-indicator';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { useInRangePage, useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import {
    type DataTableColumnDef,
    type DataTableRow,
    tableLoadError,
} from '@/lib/data-table';
import { cn, pluralize } from '@/lib/utils';
import {
    CaretDownIcon,
    CubeIcon,
    FileTextIcon,
    type Icon,
    SquaresFourIcon,
    StackIcon,
    UserIcon,
    UsersThreeIcon,
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import type { components, operations } from '@services/openapi/schema';
import { Link } from '@tanstack/react-router';
import { type ExpandedState } from '@tanstack/react-table';
import upperFirst from 'lodash/upperFirst';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ChainLine, type ChainTone, EventAction } from './event-action';
import { EventChanges, noteRevisionId } from './event-changes';
import {
    HISTORY_SEARCH_SCHEMA,
    LINKED_HISTORY_SEARCH_SCHEMA,
    USER_SCOPED_HISTORY_SEARCH_SCHEMA,
    historySearchParams,
} from './history-search-schema';

type HistoryEvent = components['schemas']['HistoryEvent'];
type HistoryListQuery = NonNullable<operations['history_list']['parameters']['query']>;

/** What a row is about: the listed event, or the event it was copied from (typed loosely by the API). */
export interface Shown {
    type: string;
    details?: string | null;
    content_type: string;
    object_id: string;
    object_label?: string | null;
    object_repr?: string;
    /** Note revision the event made, for marking or restoring it. */
    revision?: string | null;
    changes?: { added: number; removed: number } | null;
}

/** A listed event, what it is about, and whether that is the page's own object or one linked to it. */
interface Row {
    id: string;
    event: HistoryEvent;
    shown: Shown;
    copied: boolean;
    /** Set when the row is a restricted-note search. */
    search: { notes: number } | null;
    /** The event's details when they are text rather than a diff. */
    text: string | null;
    /** Whether events come before and after it (on this page or another), for the chain. */
    above: boolean;
    below: boolean;
}

/** What each kind of object is called in a sentence, and its icon (as on its pages' tabs). */
const OBJECTS: Record<string, { noun: string; Icon: Icon }> = {
    entry: { noun: 'entry', Icon: SquaresFourIcon },
    entryclass: { noun: 'entry class', Icon: StackIcon },
    note: { noun: 'note', Icon: FileTextIcon },
    team: { noun: 'team', Icon: UsersThreeIcon },
    cradleuser: { noun: 'user', Icon: UserIcon },
};

const nounOf = (contentType: string) => OBJECTS[contentType]?.noun ?? contentType;

/** Column size that shrinks a column to its content (cells do not wrap). */
const FIT = 1;
/**
 * One size for the columns that share the table's width equally, so they are evenly spaced. It is larger
 * than any table, which leaves a content-sized column beside them nothing but its content's width.
 */
const EVEN = 2000;

/** How an event's node stands out on the chain: the versions a note went through, and its current one. */
function chainTone(shown: Shown, currentRevision?: string): ChainTone | undefined {
    if (shown.revision && shown.revision === currentRevision) return 'current';
    if (
        shown.content_type === 'note' &&
        (shown.type === 'create' || shown.type === 'edit')
    )
        return 'version';
    return undefined;
}

/** Details that are a diff (a note revision or an old patch) expand under the row; other details are text. */
const isDiff = (details?: string | null) =>
    !!details && (!!noteRevisionId(details) || details.startsWith('@@ -'));

/** A restricted-note search is logged on the searching user, with the notes it returned in its details. */
function restrictedSearch(shown: Shown): { notes: number } | null {
    if (shown.type !== 'fetch' || !shown.details?.startsWith('{')) return null;
    try {
        const parsed = JSON.parse(shown.details) as {
            reason?: string;
            notes?: unknown;
        };
        if (parsed.reason !== 'restricted_note_search') return null;
        return { notes: Array.isArray(parsed.notes) ? parsed.notes.length : 0 };
    } catch {
        return null;
    }
}

/**
 * Kinds of object that receive copies of their linked objects' events (notes on entries, entries on
 * types), so their search offers `source:`.
 */
const HAS_LINKED = new Set(['entry', 'entryclass']);

export type OmittableColumn = 'object' | 'subject' | 'user' | 'date';

interface HistoryTableProps {
    /** One object's history: its own events and those of the objects linked to it. */
    contentType?: string;
    objectId?: string;
    /** One user's history: everything they did. */
    username?: string;
    /** Columns to leave out, by id. The action column carries the chain, so it always stays. */
    omitColumns?: OmittableColumn[];
    /** Per-row controls, shown right before the expand caret (e.g. restoring the note version an edit made). */
    renderActions?: (shown: Shown) => ReactNode;
    /** The note revision that is current, to mark the event that made it on the chain. */
    currentRevision?: string;
    paramPrefix?: string;
}

/**
 * History as a table: what happened, to what, by whom. Scoped to one object (an entry, an entry class, a
 * team), where events of linked objects name that object, or to one user, where each row names its object.
 * Note edits expand to their diff.
 */
export default function HistoryTable({
    contentType,
    objectId,
    username,
    omitColumns,
    renderActions,
    currentRevision,
    paramPrefix,
}: HistoryTableProps) {
    const searchSchema = username
        ? USER_SCOPED_HISTORY_SEARCH_SCHEMA
        : contentType && HAS_LINKED.has(contentType)
          ? LINKED_HISTORY_SEARCH_SCHEMA
          : HISTORY_SEARCH_SCHEMA;
    const {
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        applied: searchState,
        applySearch,
    } = useUrlPagedSearch({ schema: searchSchema, prefix: paramPrefix });
    const [expanded, setExpanded] = useState<ExpandedState>({});
    const ownNoun = contentType ? nounOf(contentType) : undefined;

    useEffect(() => {
        setExpanded({});
    }, [contentType, objectId, username]);

    const query = useMemo(
        () =>
            Object.fromEntries(
                Object.entries({
                    page,
                    page_size: pageSize,
                    content_type: contentType,
                    object_id: objectId,
                    user: username || searchState.values.user?.[0] || undefined,
                    ...historySearchParams(searchState),
                }).filter(([, value]) => value !== undefined),
            ) as HistoryListQuery,
        [page, pageSize, contentType, objectId, username, searchState],
    );

    const historyQuery = $api.useQuery(
        'get',
        '/history/',
        { params: { query } },
        {
            placeholderData: (previous, previousQuery) => {
                const shown = (
                    previousQuery?.queryKey[2] as
                        { params: { query: HistoryListQuery } } | undefined
                )?.params.query;
                const sameScope =
                    shown?.content_type === contentType &&
                    shown?.object_id === objectId &&
                    (!username || shown?.user === username);
                return sameScope ? previous : undefined;
            },
        },
    );
    const { data, isLoading, isPaused } = historyQuery;
    const outOfRange = useInRangePage(page, onPageChange, historyQuery);

    const rows = useMemo(() => {
        const results = data?.results ?? [];
        const shownPage = data?.page ?? 1;
        const lastPage = shownPage >= (data?.total_pages || 1);
        return results.map((event, index): Row => {
            const src = event.src_event as Shown | null | undefined;
            const shown = src ?? (event as Shown);
            return {
                id: event.id ?? String(index),
                event,
                shown,
                copied: !!src,
                search: restrictedSearch(shown),
                text: isDiff(shown.details) ? null : (shown.details ?? null),
                above: shownPage > 1 || index > 0,
                below: !lastPage || index < results.length - 1,
            };
        });
    }, [data]);

    const subjectless = !!omitColumns?.includes('subject');

    const columns = useMemo<DataTableColumnDef<Row>[]>(() => {
        // The chain runs down the table's left edge, so its nodes (the actions) come first.
        const kept: DataTableColumnDef<Row>[] = [
            {
                id: 'action',
                header: 'Action',
                meta: { label: 'Action' },
                size: subjectless ? EVEN : 150,
                // The chain's nodes are the actions: hiding them would leave a bare line.
                enableHiding: false,
                cell: ({ row }) => {
                    const { shown, search, text, above, below } = row.original;
                    return (
                        <EventAction
                            type={shown.type}
                            detail={subjectless ? text : null}
                            chain={{
                                above,
                                below,
                                tone: chainTone(shown, currentRevision),
                            }}
                        >
                            {search ? 'Searched' : undefined}
                        </EventAction>
                    );
                },
            },
            {
                id: 'object',
                header: 'Object',
                meta: { label: 'Object' },
                size: 130,
                cell: ({ row }) => {
                    const { shown, search } = row.original;
                    const Icon = search
                        ? FileTextIcon
                        : (OBJECTS[shown.content_type]?.Icon ?? CubeIcon);
                    return (
                        <span className='flex items-center gap-2 whitespace-nowrap'>
                            <Icon
                                aria-hidden='true'
                                className='size-4 shrink-0 text-muted-foreground'
                            />
                            {search
                                ? 'Restricted notes'
                                : upperFirst(nounOf(shown.content_type))}
                        </span>
                    );
                },
            },
            {
                id: 'subject',
                header: 'Subject',
                meta: { label: 'Subject', grow: true },
                cell: ({ row }) => {
                    const { shown, copied, search, text } = row.original;
                    // The page's own object needs no naming; anything else does.
                    const named = copied || !ownNoun;
                    const gone = shown.object_repr === 'DELETED';
                    const label =
                        shown.object_label || (gone ? 'Deleted' : shown.object_id);
                    if (search) {
                        return (
                            <span className='text-muted-foreground'>
                                {pluralize(search.notes, 'note')} found
                            </span>
                        );
                    }
                    return (
                        <span className='text-muted-foreground'>
                            {!named ? (
                                text || `This ${ownNoun}`
                            ) : (
                                <>
                                    {shown.content_type === 'note' && !gone ? (
                                        <Link
                                            to='/notes/$id'
                                            params={{ id: shown.object_id }}
                                            onClick={(e) => e.stopPropagation()}
                                            className='text-foreground underline decoration-muted-foreground/50 underline-offset-4 hover:text-primary'
                                        >
                                            {shown.object_label || 'Untitled'}
                                        </Link>
                                    ) : (
                                        <span className={gone ? '' : 'text-foreground'}>
                                            {label}
                                        </span>
                                    )}
                                    {text && ` · ${text}`}
                                </>
                            )}
                        </span>
                    );
                },
            },
            ...(username
                ? []
                : [
                      {
                          id: 'user',
                          header: 'User',
                          meta: { label: 'User' },
                          size: subjectless ? EVEN : 160,
                          cell: ({ row }) => (
                              <span className='text-muted-foreground'>
                                  {row.original.event.user?.username ?? 'unknown'}
                              </span>
                          ),
                      } satisfies DataTableColumnDef<Row>,
                  ]),
            {
                id: 'date',
                header: () => (
                    <span className={cn('block', !subjectless && 'text-right')}>
                        Date
                    </span>
                ),
                meta: { label: 'Date' },
                size: subjectless ? EVEN : 150,
                cell: ({ row }) => (
                    <span
                        className={cn(
                            'block whitespace-nowrap text-muted-foreground',
                            !subjectless && 'text-right',
                        )}
                    >
                        <DateTime value={row.original.event.created_at} />
                    </span>
                ),
            },
            {
                id: 'changes',
                header: () => <span className='block text-right'>Changes</span>,
                // Without a subject the other columns share the width equally and this one fits its
                // content in the right corner, so the columns are evenly spaced across the table.
                meta: { label: 'Changes' },
                size: subjectless ? FIT : 120,
                enableHiding: false,
                cell: ({ row }) => {
                    const actions = renderActions?.(row.original.shown);
                    if (!row.getCanExpand())
                        return actions ? (
                            <div className='flex justify-end'>{actions}</div>
                        ) : null;
                    const changes = row.original.shown.changes;
                    const counts = changes && (
                        <span className='font-mono'>
                            <span className='text-primary'>+{changes.added}</span>{' '}
                            <span className='text-destructive'>−{changes.removed}</span>
                        </span>
                    );
                    const caret = (
                        <CaretDownIcon
                            className={cn(
                                'size-4 shrink-0 text-muted-foreground transition-transform',
                                row.getIsExpanded() && 'rotate-180',
                            )}
                        />
                    );
                    return (
                        <div className='flex items-center justify-end gap-2 text-xs'>
                            {counts}
                            {actions}
                            {caret}
                        </div>
                    );
                },
            },
        ].filter((column) => !omitColumns?.includes(column.id as OmittableColumn));
        if (!subjectless) return kept;
        // Without a subject, when it happened goes right after what happened (the first column).
        const date = kept.filter((column) => column.id === 'date');
        const others = kept.filter((column) => column.id !== 'date');
        return [...others.slice(0, 1), ...date, ...others.slice(1)];
    }, [ownNoun, username, omitColumns, subjectless, renderActions, currentRevision]);

    const table = useServerTable({
        data: rows,
        columns,
        state: { expanded },
        onExpandedChange: setExpanded,
        autoResetExpanded: false,
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        getRowCanExpand: (row) => isDiff(row.original.shown.details),
        getRowId: (row) => row.id,
        pageCount: data?.total_pages || 1,
        rowCount: data?.count,
    });

    const toggleRow = useCallback((row: DataTableRow<Row>) => {
        row.toggleExpanded();
    }, []);

    const renderSubRow = useCallback((row: DataTableRow<Row>) => {
        const { shown, below } = row.original;
        if (!shown.details) return null;
        return (
            // w-0 min-w-full: fill the cell without widening the table, so long diff lines scroll in their box.
            // The diff hangs off its event's node: the line runs past it, and it starts where the
            // action's label does.
            <div className='relative w-0 min-w-full border-t bg-muted/30 py-3 pr-4 pl-10.5'>
                {below && <ChainLine part='through' />}
                <EventChanges
                    details={shown.details}
                    contentType={shown.content_type}
                    objectId={shown.object_id}
                />
            </div>
        );
    }, []);

    return (
        <ScrollArea className='flex w-full flex-col gap-2.5'>
            {isPaused && <OfflineIndicator />}
            <DataTable
                table={table}
                {...(outOfRange ? {} : tableLoadError(historyQuery))}
                isLoading={isLoading || outOfRange}
                loadingPlaceholder={
                    <TableSkeleton
                        showToolbar={false}
                        rows={8}
                        columns={columns.length}
                    />
                }
                showPagination={!isLoading}
                toolbarEnd={<DataTableViewOptions table={table} />}
                onRowClickRow={toggleRow}
                interactiveRow={(row) => row.getCanExpand()}
                renderSubRow={renderSubRow}
                emptyMessage='No history found.'
                data-testid='history-table'
            >
                <SearchInput
                    schema={searchSchema}
                    value={searchState}
                    onApply={applySearch}
                    placeholder='Search history...'
                />
            </DataTable>
            <ScrollBar orientation='horizontal' />
        </ScrollArea>
    );
}
