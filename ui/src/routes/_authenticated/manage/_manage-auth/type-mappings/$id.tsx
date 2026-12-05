import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';

const TypeMappingPage = lazy(
    () => import('@/components/domain/manage/type-mappings/type-mapping-page'),
);

export const Route = createFileRoute(
    '/_authenticated/manage/_manage-auth/type-mappings/$id',
)({
    component: TypeMappingPage,
});
