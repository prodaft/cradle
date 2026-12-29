import { tabSearch } from '@/lib/search-query/url-state';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/settings')({
    validateSearch: tabSearch,
});
