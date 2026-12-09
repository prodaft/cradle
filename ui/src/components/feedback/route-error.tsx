import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import PageBar from '@/components/layout/page-bar';
import { Button } from '@/components/ui/button';
import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty';
import { WarningCircleIcon } from '@phosphor-icons/react';
import * as Sentry from '@sentry/tanstackstart-react';
import type { ErrorComponentProps } from '@tanstack/react-router';
import { useEffect } from 'react';

/**
 * Shown in place of a page that threw while loading or rendering. It offers a page
 * reload rather than a retry: a failed code chunk (e.g. after a deploy) stays failed
 * until the app reloads, and the dock layout brings the user back to the same tab.
 */
export default function RouteError({ error }: ErrorComponentProps) {
    useDockPanelTab({ title: 'Error', icon: 'error' });

    useEffect(() => {
        if (!import.meta.env.VITE_SENTRY_DSN) return;
        Sentry.captureException(error);
    }, [error]);

    return (
        <div className='flex h-full flex-col'>
            <PageBar />
            <Empty>
                <EmptyHeader>
                    <EmptyMedia variant='icon'>
                        <WarningCircleIcon />
                    </EmptyMedia>
                    <EmptyTitle>Something went wrong</EmptyTitle>
                    <EmptyDescription>
                        This page ran into an error and couldn&apos;t be shown. Check
                        the browser console for details.
                    </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                    <Button onClick={() => location.reload()}>Reload page</Button>
                </EmptyContent>
            </Empty>
        </div>
    );
}
