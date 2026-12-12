import { validateSearchSchema } from '@/components/domain/digests/digests-list-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/digest-data/')({
    validateSearch: validateSearchSchema,
});
