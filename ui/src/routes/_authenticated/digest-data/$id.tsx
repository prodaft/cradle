import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/digest-data/$id')({
    staticData: {
        breadcrumb: 'Digest',
    },
});
