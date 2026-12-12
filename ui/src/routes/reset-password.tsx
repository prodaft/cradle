import ResetPassword from '@/components/domain/auth/reset-password';
import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute('/reset-password')({
    validateSearch: z.object({
        token: z.string().optional(),
    }),
    component: ResetPassword,
});
