import { createFileRoute } from '@tanstack/react-router';

import { validateSearchSchema } from '@/components/domain/notes/notes-list-search-schema';

export const Route = createFileRoute('/_authenticated/notes')({
    staticData: {
        breadcrumb: 'Notes',
    },
    validateSearch: validateSearchSchema,
});
