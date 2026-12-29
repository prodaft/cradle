import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import * as z from 'zod';

export const SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        {
            key: 'type',
            kind: 'enum',
            description: 'entity or artifact classes',
            values: [
                { value: 'entity', label: 'Entity' },
                { value: 'artifact', label: 'Artifact' },
            ],
        },
        { key: 'created', kind: 'date', description: 'created' },
    ],
};

export const validateSearchSchema = z.object({
    ...pagedSearchParamsShape(SEARCH_SCHEMA),
});
