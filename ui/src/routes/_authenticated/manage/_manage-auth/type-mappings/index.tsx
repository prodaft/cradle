import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import * as z from 'zod';

const TypeMappingsList = lazy(
    () => import('@/components/domain/manage/type-mappings/type-mappings-list'),
);

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/type-mappings/',
)({
    validateSearch: z.object({
        mappings_page: z.coerce.number().optional(),
        mappings_pagesize: z.coerce.number().optional(),
        mappings_search: z.string().optional(),
    }),
    component: TypeMappingsList,
});
