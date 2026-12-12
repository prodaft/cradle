import Login from '@/components/domain/auth/login';
import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute('/_auth/login')({
    validateSearch: z.object({
        from: z.string().optional(),
    }),
    component: Login,
});
