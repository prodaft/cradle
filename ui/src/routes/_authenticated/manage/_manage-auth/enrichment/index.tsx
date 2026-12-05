import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import * as z from 'zod';

const ManageEnrichmentList = lazy(
    () => import('@/components/domain/manage/enrichment/manage-enrichment-list'),
);

export const Route = createFileRoute('/_authenticated/manage/_manage-auth/enrichment/')(
    {
        validateSearch: z.object({
            enrichers_page: z.coerce.number().optional(),
            enrichers_pagesize: z.coerce.number().optional(),
            enrichers_search: z.string().optional(),
        }),
        component: ManageEnrichmentList,
    },
);
