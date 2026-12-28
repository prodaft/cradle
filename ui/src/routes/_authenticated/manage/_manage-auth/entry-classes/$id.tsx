import { validateSearchSchema } from '@/components/domain/manage/entry-classes/entry-class-settings-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/entry-classes/$id',
)({
    validateSearch: validateSearchSchema,
});
