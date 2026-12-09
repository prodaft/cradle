import NotFound from '@/components/feedback/not-found';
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
import { getDisplayMessage, parseQueryError } from '@/lib/api';
import { LockIcon, WarningCircleIcon } from '@phosphor-icons/react';

interface LoadErrorProps {
    error: unknown;
    onRetry: () => void;
    retrying?: boolean;
    notFoundMessage?: string;
}

/**
 * Shown in place of a page whose data could not be loaded: "Not found" for a 404, no
 * access for a 403, otherwise what went wrong and a button to try again.
 */
export default function LoadError({
    error,
    onRetry,
    retrying = false,
    notFoundMessage,
}: LoadErrorProps) {
    const parsed = parseQueryError(error);
    const forbidden = parsed.status === 403;
    useDockPanelTab(
        forbidden
            ? { title: 'No access', icon: 'not-found' }
            : { title: 'Error', icon: 'error' },
        parsed.status !== 404,
    );

    if (parsed.status === 404) {
        return <NotFound message={notFoundMessage} />;
    }

    return (
        <div className='flex h-full flex-col'>
            <PageBar />
            <Empty>
                <EmptyHeader>
                    <EmptyMedia variant='icon'>
                        {forbidden ? <LockIcon /> : <WarningCircleIcon />}
                    </EmptyMedia>
                    <EmptyTitle>
                        {forbidden ? 'No access' : "Couldn't load this page"}
                    </EmptyTitle>
                    <EmptyDescription>{getDisplayMessage(parsed)}</EmptyDescription>
                </EmptyHeader>
                {!forbidden && (
                    <EmptyContent>
                        <Button onClick={() => onRetry()} disabled={retrying}>
                            {retrying ? 'Trying again…' : 'Try again'}
                        </Button>
                    </EmptyContent>
                )}
            </Empty>
        </div>
    );
}
