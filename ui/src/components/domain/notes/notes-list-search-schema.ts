import type { QualifierSpec, SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import { noteListStatusEnumValues } from '@services/openapi/schema';
import * as z from 'zod';

type StatusSlug = (typeof noteListStatusEnumValues)[number];

const STATUS_LABELS = {
    fleeting: 'Drafts',
    published: 'Published (any status)',
    healthy: 'Healthy',
    warning: 'Warning',
    invalid: 'Invalid',
    processing: 'Processing',
} satisfies Record<StatusSlug, string>;

const STATUS_VALUES = (Object.keys(STATUS_LABELS) as StatusSlug[]).map((value) => ({
    value,
    label: STATUS_LABELS[value],
}));

export const DEFAULT_ORDER_BY = '-created_at';

function notesSearchSchema(withFleeting: boolean): SearchSchema {
    const qualifiers: QualifierSpec[] = [
        {
            key: 'status',
            kind: 'enum',
            description: 'status',
            multiple: true,
            values: withFleeting
                ? STATUS_VALUES
                : STATUS_VALUES.filter((v) => v.value !== 'fleeting'),
        },
        {
            key: 'author',
            kind: 'text',
            description: 'author username',
            example: 'alice',
        },
        {
            key: 'editor',
            kind: 'text',
            description: 'last editor username',
            example: 'bob',
        },
        { key: 'created', kind: 'date', description: 'created' },
        { key: 'updated', kind: 'date', description: 'updated' },
    ];
    return {
        qualifiers,
        sortFields: [
            { value: 'title' },
            { value: 'author' },
            { value: 'editor' },
            { value: 'created', api: 'created_at' },
            { value: 'updated', api: 'updated_at' },
        ],
    };
}

export const NOTES_SEARCH_SCHEMA = notesSearchSchema(true);

/** For entry-scoped lists, which never show fleeting notes. */
export const NOTES_SEARCH_SCHEMA_NO_FLEETING = notesSearchSchema(false);

export const validateSearchSchema = z.object(
    pagedSearchParamsShape(NOTES_SEARCH_SCHEMA),
);
