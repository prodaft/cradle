import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/entry-classes/',
)({
    validateSearch: z.object({
        entry_classes_page: z.coerce.number().optional(),
        entry_classes_pagesize: z.coerce.number().optional(),
        entry_classes_search: z.string().optional(),
    }),
});
