import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/type-mappings',
)({
    staticData: {
        breadcrumb: 'Type Mappings',
    },
});
