import { Button } from '@/components/ui/button';
import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty';
import { parseQueryError } from '@/lib/api';
import { WarningCircleIcon } from '@phosphor-icons/react';

interface SectionLoadErrorProps {
    title: string;
    error: unknown;
    onRetry?: () => void;
    retrying?: boolean;
    className?: string;
}

/**
 * Shown in place of part of a page (a settings tab, a dialog body) whose data could not
 * be loaded: what went wrong and a button to try again. LoadError covers whole pages.
 */
export default function SectionLoadError({
    title,
    error,
    onRetry,
    retrying = false,
    className,
}: SectionLoadErrorProps) {
    return (
        <Empty className={className}>
            <EmptyHeader>
                <EmptyMedia variant='icon'>
                    <WarningCircleIcon />
                </EmptyMedia>
                <EmptyTitle>{title}</EmptyTitle>
                <EmptyDescription>{parseQueryError(error).detail}</EmptyDescription>
            </EmptyHeader>
            {onRetry && (
                <EmptyContent>
                    <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={() => onRetry()}
                        disabled={retrying}
                    >
                        {retrying ? 'Trying again…' : 'Try again'}
                    </Button>
                </EmptyContent>
            )}
        </Empty>
    );
}
