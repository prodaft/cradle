import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { parseQueryError } from '@/lib/api';

interface InlineLoadErrorProps {
    /** What could not be loaded, e.g. "the entity classes". */
    what: string;
    error: unknown;
    onRetry: () => void;
    retrying?: boolean;
}

/**
 * Shown next to a form control whose options could not be loaded, so an empty list is not
 * mistaken for "none exist". SectionLoadError covers whole sections.
 */
export default function InlineLoadError({
    what,
    error,
    onRetry,
    retrying = false,
}: InlineLoadErrorProps) {
    return (
        <FieldError className='flex flex-wrap items-center gap-x-2'>
            <span>
                Couldn&apos;t load {what}: {parseQueryError(error).detail}
            </span>
            <Button
                type='button'
                variant='link'
                size='xs'
                className='h-auto p-0'
                onClick={() => onRetry()}
                disabled={retrying}
            >
                {retrying ? 'Trying again…' : 'Try again'}
            </Button>
        </FieldError>
    );
}
