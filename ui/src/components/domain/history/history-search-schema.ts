import { dayEndIso, dayStartIso } from '@/lib/search-query/dates';
import type {
    QualifierSpec,
    SearchSchema,
    SearchState,
} from '@/lib/search-query/search-schema';
import type { operations } from '@services/openapi/schema';

type HistoryListQuery = NonNullable<operations['history_list']['parameters']['query']>;
type EventType = NonNullable<HistoryListQuery['type']>;
type Source = NonNullable<HistoryListQuery['source']>;

/** What each event type did, as the history table's Action column and the `type:` suggestions word it. */
const EVENT_TYPE_LABELS = {
    create: 'Created',
    edit: 'Edited',
    delete: 'Deleted',
    fetch: 'Opened',
    login: 'Signed in',
    publish: 'Published',
    unpublish: 'Unpublished',
    share: 'Shared',
} satisfies Record<EventType, string>;

const EVENT_TYPE_VALUES = (Object.keys(EVENT_TYPE_LABELS) as EventType[]).map(
    (value) => ({ value, label: EVENT_TYPE_LABELS[value] }),
);

/** What an event type did ("Opened" for `fetch`); unknown types come back as they are. */
export function eventTypeLabel(type: string): string {
    return isEventType(type) ? EVENT_TYPE_LABELS[type] : type;
}

const TYPE_QUALIFIER: QualifierSpec = {
    key: 'type',
    kind: 'enum',
    description: 'event type',
    values: EVENT_TYPE_VALUES,
};

const DATE_QUALIFIER: QualifierSpec = {
    key: 'date',
    kind: 'date',
    description: 'event date',
};

const USER_QUALIFIER: QualifierSpec = {
    key: 'user',
    kind: 'text',
    description: 'username (exact)',
    aliases: ['username'],
    example: 'admin',
};

const SOURCE_LABELS = {
    own: "This object's own events",
    linked: 'Events of linked objects',
} satisfies Record<Source, string>;

const SOURCE_QUALIFIER: QualifierSpec = {
    key: 'source',
    kind: 'enum',
    description: 'own events, or those of linked objects',
    values: (Object.keys(SOURCE_LABELS) as Source[]).map((value) => ({
        value,
        label: SOURCE_LABELS[value],
    })),
};

/** History scoped to a fixed user: no `user:` qualifier. */
export const USER_SCOPED_HISTORY_SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [TYPE_QUALIFIER, DATE_QUALIFIER],
};

/** One object's history. */
export const HISTORY_SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [USER_QUALIFIER, TYPE_QUALIFIER, DATE_QUALIFIER],
};

/** One object's history where linked objects' events are copied in: adds `source:`. */
export const LINKED_HISTORY_SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [USER_QUALIFIER, TYPE_QUALIFIER, SOURCE_QUALIFIER, DATE_QUALIFIER],
};

export const HISTORY_PARAM_PREFIX = 'history';

function isEventType(value: string | undefined): value is EventType {
    return !!value && Object.hasOwn(EVENT_TYPE_LABELS, value);
}

function isSource(value: string | undefined): value is Source {
    return !!value && Object.hasOwn(SOURCE_LABELS, value);
}

/** Maps search-bar state to the `/history/` query params it controls (`user:` excluded). */
export function historySearchParams(
    state: SearchState,
): Pick<
    HistoryListQuery,
    'type' | 'source' | 'created_at_gte' | 'created_at_lte' | 'search'
> {
    const type = state.values.type?.[0];
    const source = state.values.source?.[0];
    const date = state.dates.date;
    return {
        type: isEventType(type) ? type : undefined,
        source: isSource(source) ? source : undefined,
        created_at_gte: dayStartIso(date?.after),
        created_at_lte: dayEndIso(date?.before),
        search: state.q || undefined,
    };
}
