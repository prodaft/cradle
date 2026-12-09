import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/home')({
    staticData: {
        breadcrumb: 'Home',
    },
});
