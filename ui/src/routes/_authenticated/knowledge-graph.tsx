import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/knowledge-graph')({
    staticData: {
        breadcrumb: 'Graph Explorer',
    },
});
