import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import { type components, digestStatusEnumValues } from '@services/openapi/schema';
import startCase from 'lodash/startCase';
import * as z from 'zod';

const SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        {
            key: 'status',
            kind: 'enum',
            description: 'status',
            values: digestStatusEnumValues.map((value) => ({
                value,
                label: startCase(value),
            })),
        },
        {
            key: 'user',
            aliases: ['username', 'author'],
            kind: 'text',
            description: 'author username',
            example: 'alice',
        },
        { key: 'created', kind: 'date', description: 'created' },
    ],
    sortFields: [
        { value: 'title', label: 'Title' },
        { value: 'type', label: 'Type', api: 'digest_type' },
        { value: 'user', label: 'User' },
        { value: 'status', label: 'Status' },
        { value: 'created', label: 'Created At', api: 'created_at' },
    ],
};

export function digestsSearchSchema(
    digestTypes: readonly components['schemas']['DigestSubclass'][],
): SearchSchema {
    return {
        ...SEARCH_SCHEMA,
        qualifiers: [
            ...SEARCH_SCHEMA.qualifiers!,
            {
                key: 'type',
                kind: 'enum',
                description: 'digest type',
                values: digestTypes.map((type) => ({
                    value: type.class_name,
                    label: type.name,
                })),
            },
        ],
    };
}

export const validateSearchSchema = z.object(
    pagedSearchParamsShape(digestsSearchSchema([])),
);
