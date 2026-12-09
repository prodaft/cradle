import { validateSearchSchema } from '@/components/domain/enrichment/enrichment-list-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/enrichment/')({
    validateSearch: validateSearchSchema,
});
