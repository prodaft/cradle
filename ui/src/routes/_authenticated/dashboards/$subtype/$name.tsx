import { dashboardValidateSearchSchema } from '@/components/domain/notes/notes-list-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/dashboards/$subtype/$name')({
    validateSearch: dashboardValidateSearchSchema,
});
