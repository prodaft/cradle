import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';

const HomePage = lazy(() => import('@/components/domain/home/home-page'));

export const Route = createFileRoute('/_authenticated/home')({
    staticData: {
        breadcrumb: 'Home',
    },
    component: HomePage,
});
