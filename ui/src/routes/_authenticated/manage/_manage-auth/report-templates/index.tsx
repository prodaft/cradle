import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/report-templates/',
)({
    validateSearch: z.object({
        templates_page: z.coerce.number().optional(),
        templates_pagesize: z.coerce.number().optional(),
        templates_search: z.string().optional(),
    }),
});
