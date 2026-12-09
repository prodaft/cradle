import { dashboardValidateSearchSchema } from '@/components/domain/notes/notes-list-search-schema';
import { FILE_DASHBOARD_SUBTYPE } from '@/lib/dashboard';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/dashboards/$subtype/$name')({
    staticData: {
        breadcrumb: (match: any) =>
            match.params.subtype === FILE_DASHBOARD_SUBTYPE
                ? 'File'
                : match.params.name || 'Dashboard',
    },
    validateSearch: dashboardValidateSearchSchema,
});
