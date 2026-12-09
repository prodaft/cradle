import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/enrichment/')(
    {
        validateSearch: z.object({
            enrichers_page: z.coerce.number().optional(),
            enrichers_pagesize: z.coerce.number().optional(),
            enrichers_search: z.string().optional(),
        }),
    },
);
