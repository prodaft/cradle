import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/users/$id')({
    staticData: {
        breadcrumb: 'User Details',
    },
    validateSearch: z.object({
        tab: z.string().optional(),
    }),
});
