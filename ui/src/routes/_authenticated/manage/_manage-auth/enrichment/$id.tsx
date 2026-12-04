import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';

const EnrichmentSettingsPage = lazy(
    () => import('@/components/domain/manage/enrichment/enrichment-settings-page'),
);

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/enrichment/$id',
)({
    component: EnrichmentSettingsPage,
});
