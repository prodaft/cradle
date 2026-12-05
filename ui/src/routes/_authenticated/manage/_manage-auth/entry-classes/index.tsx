import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import * as z from 'zod';

const EntryClassesList = lazy(
    () => import('@/components/domain/manage/entry-classes/entry-classes-list'),
);

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/entry-classes/',
)({
    validateSearch: z.object({
        entry_classes_page: z.coerce.number().optional(),
        entry_classes_pagesize: z.coerce.number().optional(),
        entry_classes_search: z.string().optional(),
    }),
    component: EntryClassesList,
});
