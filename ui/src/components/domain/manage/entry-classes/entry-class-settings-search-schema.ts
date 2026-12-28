import { LINKED_HISTORY_SEARCH_SCHEMA } from '@/components/domain/history/history-search-schema';
import { pagedSearchParamsShape, tabParam } from '@/lib/search-query/url-state';
import * as z from 'zod';

export const validateSearchSchema = z.object({
    tab: tabParam,
    ...pagedSearchParamsShape(LINKED_HISTORY_SEARCH_SCHEMA),
});
