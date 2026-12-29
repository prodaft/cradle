import {
    HISTORY_PARAM_PREFIX,
    USER_SCOPED_HISTORY_SEARCH_SCHEMA,
} from '@/components/domain/history/history-search-schema';
import { EFFECTIVE_ACCESS_SEARCH_SCHEMA } from '@/components/domain/manage/access-options';
import {
    SESSIONS_PARAM_PREFIX,
    SESSIONS_SEARCH_SCHEMA,
} from '@/components/domain/user/active-sessions-search-schema';
import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape, tabParam } from '@/lib/search-query/url-state';
import * as z from 'zod';

export const PERMISSIONS_PARAM_PREFIX = 'permissions';
export const TEAMS_PARAM_PREFIX = 'teams';

export const TEAMS_SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        {
            key: 'role',
            kind: 'enum',
            description: "the user's role in the team",
            values: [
                { value: 'lead', label: 'Lead' },
                { value: 'member', label: 'Member' },
                { value: 'none', label: 'Not a member' },
            ],
        },
    ],
};

export const validateSearchSchema = z.object({
    tab: tabParam,
    ...pagedSearchParamsShape(EFFECTIVE_ACCESS_SEARCH_SCHEMA, PERMISSIONS_PARAM_PREFIX),
    ...pagedSearchParamsShape(TEAMS_SEARCH_SCHEMA, TEAMS_PARAM_PREFIX),
    ...pagedSearchParamsShape(USER_SCOPED_HISTORY_SEARCH_SCHEMA, HISTORY_PARAM_PREFIX),
    ...pagedSearchParamsShape(SESSIONS_SEARCH_SCHEMA, SESSIONS_PARAM_PREFIX),
});
