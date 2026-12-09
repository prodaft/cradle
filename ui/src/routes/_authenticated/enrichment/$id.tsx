import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/enrichment/$id')({
    staticData: {
        breadcrumb: 'Enrichment Results',
    },
});
