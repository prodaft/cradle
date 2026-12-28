import {
    HISTORY_PARAM_PREFIX,
    LINKED_HISTORY_SEARCH_SCHEMA,
} from '@/components/domain/history/history-search-schema';
import {
    ACCESS_QUALIFIER,
    EFFECTIVE_ACCESS_SEARCH_SCHEMA,
} from '@/components/domain/manage/access-options';
import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape, tabParam } from '@/lib/search-query/url-state';
import * as z from 'zod';

export const ENTITY_USERS_PARAM_PREFIX = 'users';
export const ENTITY_TEAMS_PARAM_PREFIX = 'teams';

export const ENTITY_TEAMS_SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [{ ...ACCESS_QUALIFIER, description: "the team's access" }],
};

export const validateSearchSchema = z.object({
    tab: tabParam,
    ...pagedSearchParamsShape(
        EFFECTIVE_ACCESS_SEARCH_SCHEMA,
        ENTITY_USERS_PARAM_PREFIX,
    ),
    ...pagedSearchParamsShape(ENTITY_TEAMS_SEARCH_SCHEMA, ENTITY_TEAMS_PARAM_PREFIX),
    ...pagedSearchParamsShape(LINKED_HISTORY_SEARCH_SCHEMA, HISTORY_PARAM_PREFIX),
});
