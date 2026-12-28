import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import * as z from 'zod';

export const SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        {
            key: 'visibility',
            kind: 'enum',
            description: 'whether every user can read the entity',
            values: [
                { value: 'public', label: 'Public' },
                { value: 'private', label: 'Private' },
            ],
        },
        { key: 'created', kind: 'date', description: 'created' },
    ],
};

export const validateSearchSchema = z.object({
    ...pagedSearchParamsShape(SEARCH_SCHEMA),
});
