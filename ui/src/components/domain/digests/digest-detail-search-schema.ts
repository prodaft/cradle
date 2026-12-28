import { FREE_TEXT_SCHEMA } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import * as z from 'zod';

const DIGEST_TABS = ['relations', 'notes', 'warnings', 'errors'] as const;

export type DigestTab = (typeof DIGEST_TABS)[number];

export const validateSearchSchema = z.object({
    tab: z.enum(DIGEST_TABS).optional().catch(undefined),
    ...pagedSearchParamsShape(FREE_TEXT_SCHEMA),
});
