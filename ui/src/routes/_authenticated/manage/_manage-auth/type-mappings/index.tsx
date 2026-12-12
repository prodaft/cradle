import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/type-mappings/',
)({
    validateSearch: z.object({
        mappings_page: z.coerce.number().optional(),
        mappings_pagesize: z.coerce.number().optional(),
        mappings_search: z.string().optional(),
    }),
});
