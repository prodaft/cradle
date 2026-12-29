import { validateSearchSchema } from '@/components/domain/user/account-settings-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/settings')({
    validateSearch: validateSearchSchema,
});
