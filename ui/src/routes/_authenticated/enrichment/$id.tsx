import { validateSearchSchema } from '@/components/domain/enrichment/enrichment-results-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/enrichment/$id')({
    validateSearch: validateSearchSchema,
});
