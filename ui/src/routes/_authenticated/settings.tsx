import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute('/_authenticated/settings')({
    staticData: {
        breadcrumb: 'Settings',
    },
    validateSearch: z.object({
        tab: z.string().optional(),
        sessions_page: z.coerce.number().optional(),
        sessions_pagesize: z.coerce.number().optional(),
    }),
});
