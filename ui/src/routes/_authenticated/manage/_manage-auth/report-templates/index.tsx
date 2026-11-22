import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';

const ReportTemplatesList = lazy(
    () => import('@/components/domain/manage/report-template/report-templates-list'),
);

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/report-templates/',
)({
    component: ReportTemplatesList,
});
