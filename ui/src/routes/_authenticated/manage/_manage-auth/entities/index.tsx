import { validateSearchSchema } from '@/components/domain/manage/entities/entities-list-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/entities/')({
    validateSearch: validateSearchSchema,
});
