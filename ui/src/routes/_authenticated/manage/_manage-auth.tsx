import { canOpenManagePath } from '@/lib/auth';
import { createFileRoute, notFound } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth')({
    beforeLoad: ({ location }) => {
        if (!canOpenManagePath(location.pathname)) throw notFound();
    },
});
