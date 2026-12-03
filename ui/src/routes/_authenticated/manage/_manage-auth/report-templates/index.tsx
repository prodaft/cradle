import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import * as z from 'zod';

const ReportTemplatesList = lazy(
    () => import('@/components/domain/manage/report-templates/report-templates-list'),
);

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/report-templates/',
)({
    validateSearch: z.object({
        templates_page: z.coerce.number().optional(),
        templates_pagesize: z.coerce.number().optional(),
        templates_search: z.string().optional(),
    }),
    component: ReportTemplatesList,
});
