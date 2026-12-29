import { validateSearchSchema } from '@/components/domain/manage/users/user-settings-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/users/$id')({
    validateSearch: validateSearchSchema,
});
