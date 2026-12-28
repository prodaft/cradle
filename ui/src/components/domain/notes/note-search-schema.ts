import { HISTORY_SEARCH_SCHEMA } from '@/components/domain/history/history-search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import * as z from 'zod';
import { ViewMode } from './constants';

/** Search params of a note page, shared by the app router and the dock panel router. */
export const noteSearchSchema = z.object({
    heading: z.string().optional(),
    view: z.enum(ViewMode).optional().catch(undefined),
    source: z.boolean().optional(),
    share: z.string().optional(),
    ...pagedSearchParamsShape(HISTORY_SEARCH_SCHEMA),
});

/** What a view change keeps; the history table's params reset. */
export function notePageParams(search: Record<string, unknown>) {
    const { heading, source, share } = search as z.infer<typeof noteSearchSchema>;
    return { heading, source, share };
}
