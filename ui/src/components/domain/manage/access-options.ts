import type { QualifierSpec, SearchSchema } from '@/lib/search-query/search-schema';
import { accessTypeEnumValues } from '@services/openapi/schema';

const ACCESS_LABELS = {
    none: 'None',
    read: 'Read',
    'read-write': 'Read-Write',
} satisfies Record<(typeof accessTypeEnumValues)[number], string>;

export const ACCESS_OPTIONS = accessTypeEnumValues.map((value) => ({
    value,
    label: ACCESS_LABELS[value],
}));

export const ACCESS_QUALIFIER = {
    key: 'access',
    kind: 'enum',
    description: 'access level',
    values: ACCESS_OPTIONS,
} satisfies QualifierSpec;

export const EFFECTIVE_ACCESS_SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        {
            ...ACCESS_QUALIFIER,
            description: 'effective access (direct, team or public)',
        },
    ],
};
