import { validateSearchSchema } from '@/components/domain/reports/reports-list-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/reports')({
    staticData: {
        breadcrumb: 'Reports',
    },
    validateSearch: validateSearchSchema,
});
