import ConfirmEmail from '@/components/domain/auth/confirm-email';
import { createFileRoute } from '@tanstack/react-router';
import * as z from 'zod';

export const Route = createFileRoute('/confirm-email')({
    validateSearch: z.object({
        token: z.string().optional(),
    }),
    component: ConfirmEmail,
});
