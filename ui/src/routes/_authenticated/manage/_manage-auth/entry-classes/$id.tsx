import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import * as z from 'zod';

const EntryClassSettingsPage = lazy(
    () => import('@/components/domain/manage/entry-classes/entry-class-settings-page'),
);

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/entry-classes/$id',
)({
    staticData: {
        breadcrumb: 'Entry Class Details',
    },
    validateSearch: z.object({
        tab: z.string().optional(),
    }),
    component: EntryClassSettingsPage,
});
