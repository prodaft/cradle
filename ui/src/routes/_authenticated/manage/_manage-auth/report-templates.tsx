import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/report-templates',
)({
    staticData: {
        breadcrumb: 'Report Templates',
    },
});
