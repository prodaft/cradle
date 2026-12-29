import { validateSearchSchema } from '@/components/domain/dashboard/dashboard-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/dashboards/$subtype/$name')({
    validateSearch: validateSearchSchema,
});
