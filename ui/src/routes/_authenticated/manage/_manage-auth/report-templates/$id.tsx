import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import * as z from 'zod';

const ReportTemplatePage = lazy(
    () => import('@/components/domain/manage/report-templates/report-template-page'),
);

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/report-templates/$id',
)({
    staticData: {
        breadcrumb: 'Report Template',
    },
    validateSearch: z.object({
        tab: z.string().optional(),
    }),
    component: ReportTemplatePage,
});
