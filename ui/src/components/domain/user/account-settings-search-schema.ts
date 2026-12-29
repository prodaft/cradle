import { pagedSearchParamsShape, tabParam } from '@/lib/search-query/url-state';
import * as z from 'zod';
import { SESSIONS_SEARCH_SCHEMA } from './active-sessions-search-schema';

export const validateSearchSchema = z.object({
    tab: tabParam,
    ...pagedSearchParamsShape(SESSIONS_SEARCH_SCHEMA),
});
