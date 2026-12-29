import { USER_ROLE_OPTIONS } from '@/lib/auth';
import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import * as z from 'zod';

export const SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        { key: 'role', kind: 'enum', description: 'role', values: USER_ROLE_OPTIONS },
        {
            key: 'status',
            kind: 'enum',
            description: 'whether the account is enabled',
            values: [
                { value: 'active', label: 'Active' },
                { value: 'inactive', label: 'Inactive' },
            ],
        },
        { key: 'created', aliases: ['joined'], kind: 'date', description: 'created' },
    ],
    sortFields: [
        { value: 'user', label: 'User', api: 'username' },
        { value: 'role', label: 'Role' },
        { value: 'active', label: 'Last Active', api: 'last_active_at' },
        { value: 'created', label: 'Created At', api: 'date_joined' },
    ],
};

export const validateSearchSchema = z.object({
    ...pagedSearchParamsShape(SEARCH_SCHEMA),
});
