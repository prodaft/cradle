import { ExternalLinkConfirmProvider } from '@/components/base/external-link-confirm/external-link-confirm';
import PageLoader from '@/components/base/page-loader/page-loader';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AuthProvider } from '@/contexts/auth/auth-provider';
import { QueryProvider } from '@/contexts/query/query-provider';
import * as Sentry from '@sentry/react';
import '@styles/main.css';
import {
    createRootRoute,
    Outlet,
    type ErrorComponentProps,
} from '@tanstack/react-router';
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools';
import { ThemeProvider } from 'next-themes';
import { Suspense, useEffect } from 'react';

function RootErrorComponent({ error }: ErrorComponentProps) {
    useEffect(() => {
        if (!import.meta.env.VITE_SENTRY_DSN) return;
        Sentry.captureException(error);
    }, [error]);
    return (
        <div
            className='flex h-full w-full items-center justify-center p-6 text-sm text-destructive'
            role='alert'
        >
            Something went wrong. Please refresh the page or try again later.
        </div>
    );
}

export const Route = createRootRoute({
    errorComponent: RootErrorComponent,
    component: RootComponent,
});

function RootComponent() {
    return (
        <AuthProvider>
            <QueryProvider>
                <ThemeProvider
                    attribute='data-theme'
                    defaultTheme='dark'
                    disableTransitionOnChange
                    storageKey='ui-theme'
                    scriptProps={{ type: 'application/json' }}
                >
                    <Toaster
                        toastOptions={{
                            classNames: {
                                toast: 'cn-toast',
                                title: 'whitespace-pre-line',
                                description: 'whitespace-pre-line',
                            },
                        }}
                    />
                    <TooltipProvider>
                        <div id='root-content'>
                            <ExternalLinkConfirmProvider>
                                <Suspense fallback={<PageLoader fill='screen' logo />}>
                                    <Outlet />
                                </Suspense>
                            </ExternalLinkConfirmProvider>
                        </div>
                        <div id='portal-root' />
                    </TooltipProvider>
                </ThemeProvider>
            </QueryProvider>
            {import.meta.env.DEV && <TanStackRouterDevtools />}
        </AuthProvider>
    );
}
