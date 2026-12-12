import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/teams/')({
    validateSearch: z.object({
        teams_page: z.coerce.number().optional(),
        teams_pagesize: z.coerce.number().optional(),
        teams_search: z.string().optional(),
    }),
});
