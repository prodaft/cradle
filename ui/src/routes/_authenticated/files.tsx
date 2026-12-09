import { validateSearchSchema } from '@/components/domain/files/files-list-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/files')({
    staticData: {
        breadcrumb: 'Files',
    },
    validateSearch: validateSearchSchema,
});
