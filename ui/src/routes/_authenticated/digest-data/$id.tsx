import { validateSearchSchema } from '@/components/domain/digests/digest-detail-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/digest-data/$id')({
    validateSearch: validateSearchSchema,
});
