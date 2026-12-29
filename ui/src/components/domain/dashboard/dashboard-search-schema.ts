import { SEARCH_SCHEMA as ENRICHMENT_SEARCH_SCHEMA } from '@/components/domain/enrichment/enrichment-list-search-schema';
import { FILES_SEARCH_SCHEMA } from '@/components/domain/files/files-list-search-schema';
import { LINKED_HISTORY_SEARCH_SCHEMA } from '@/components/domain/history/history-search-schema';
import { NOTES_SEARCH_SCHEMA } from '@/components/domain/notes/notes-list-search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import * as z from 'zod';
import { relationsSearchSchema } from './relations-search-schema';

export const validateSearchSchema = z.object({
    heading: z.string().optional(),
    tab: z
        .enum(['notes', 'relations', 'files', 'enrichment', 'history', 'entries'])
        .optional()
        .catch(undefined),
    ...pagedSearchParamsShape(NOTES_SEARCH_SCHEMA),
    ...pagedSearchParamsShape(relationsSearchSchema([])),
    ...pagedSearchParamsShape(FILES_SEARCH_SCHEMA),
    ...pagedSearchParamsShape(ENRICHMENT_SEARCH_SCHEMA),
    ...pagedSearchParamsShape(LINKED_HISTORY_SEARCH_SCHEMA),
});
