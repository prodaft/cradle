import { validateSearchSchema } from '@/components/domain/manage/teams/teams-list-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/teams/')({
    validateSearch: validateSearchSchema,
});
