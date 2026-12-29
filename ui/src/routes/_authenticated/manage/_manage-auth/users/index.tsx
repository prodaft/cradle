import { validateSearchSchema } from '@/components/domain/manage/users/users-list-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/users/')({
    validateSearch: validateSearchSchema,
});
