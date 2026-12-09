import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/users/')({
    validateSearch: z.object({
        users_page: z.coerce.number().optional(),
        users_pagesize: z.coerce.number().optional(),
        users_search: z.string().optional(),
        users_role: z.string().optional(),
    }),
});
