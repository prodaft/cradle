import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import PageBar from '@/components/layout/page-bar';
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty';
import { MagnifyingGlassIcon } from '@phosphor-icons/react';

interface NotFoundProps {
    message?: string;
}

/**
 * NotFound component - a placeholder component for pages that are not found, under a
 * page bar that links back to the pages above (e.g. "Notes / Not found").
 */
export default function NotFound({ message }: NotFoundProps) {
    useDockPanelTab({ title: 'Not found', icon: 'not-found' });
    return (
        <div className='flex h-full flex-col'>
            <PageBar />
            <Empty>
                <EmptyHeader>
                    <EmptyMedia variant='icon'>
                        <MagnifyingGlassIcon />
                    </EmptyMedia>
                    <EmptyTitle>404 - Not Found</EmptyTitle>
                    <EmptyDescription>
                        {message || "The page you're looking for doesn't exist."}
                    </EmptyDescription>
                </EmptyHeader>
            </Empty>
        </div>
    );
}
