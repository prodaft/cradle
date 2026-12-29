import { cn } from '@/lib/utils';
import {
    ArrowDownIcon,
    ArrowUpIcon,
    EyeIcon,
    type Icon,
    PencilSimpleIcon,
    PlusIcon,
    ShareNetworkIcon,
    SignInIcon,
    TrashIcon,
} from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { eventTypeLabel } from './history-search-schema';

/** Icon and colour per action: edits and opens recede, so creating, publishing and deleting stand out. */
const DEFAULT_ACTION: { Icon: Icon; className: string } = {
    Icon: PencilSimpleIcon,
    className: 'text-muted-foreground',
};
const ACTION_STYLES: Record<string, { Icon: Icon; className: string }> = {
    edit: DEFAULT_ACTION,
    create: { Icon: PlusIcon, className: 'text-foreground' },
    publish: { Icon: ArrowUpIcon, className: 'text-primary' },
    unpublish: { Icon: ArrowDownIcon, className: 'text-muted-foreground' },
    delete: { Icon: TrashIcon, className: 'text-destructive' },
    fetch: { Icon: EyeIcon, className: 'text-muted-foreground' },
    login: { Icon: SignInIcon, className: 'text-muted-foreground' },
    share: { Icon: ShareNetworkIcon, className: 'text-muted-foreground' },
};

/**
 * Part of the line joining a table's events in order, through the middle of the first column (its
 * cell's 0.5rem padding plus half the 1.5rem node). The cell must be positioned.
 */
export function ChainLine({ part }: { part: 'above' | 'below' | 'through' }) {
    return (
        <span
            aria-hidden='true'
            className={cn(
                'pointer-events-none absolute left-5 w-px -translate-x-1/2 bg-muted-foreground/35',
                part === 'above' && 'top-0 h-[calc(50%-0.75rem)]',
                part === 'below' && 'bottom-0 h-[calc(50%-0.75rem)]',
                part === 'through' && 'inset-y-0',
            )}
        />
    );
}

/** A node that stands out on the chain: a version of a note, or its current version. */
export type ChainTone = 'version' | 'current';

const NODE_TONES: Record<ChainTone | 'event', string> = {
    event: 'border-muted-foreground/35',
    version: 'border-primary/60 text-primary',
    current: 'border-primary bg-primary text-primary-foreground',
};

/**
 * What a history event did, as an icon and a word ("Opened"); `children` rewords it and `detail` follows
 * it, wrapping within the column rather than widening it. The icon is a node on the line joining the event
 * to those listed before and after it.
 */
export function EventAction({
    type,
    children,
    detail,
    chain,
}: {
    type: string;
    children?: ReactNode;
    detail?: string | null;
    chain: { above: boolean; below: boolean; tone?: ChainTone };
}) {
    const { Icon, className } = ACTION_STYLES[type] ?? DEFAULT_ACTION;
    const label = children ?? eventTypeLabel(type);
    return (
        <span
            className={cn(
                'flex items-center gap-2.5',
                detail ? 'w-0 min-w-full whitespace-normal' : 'whitespace-nowrap',
                className,
            )}
        >
            {chain.above && <ChainLine part='above' />}
            {chain.below && <ChainLine part='below' />}
            <span
                className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border',
                    NODE_TONES[chain.tone ?? 'event'],
                )}
            >
                <Icon aria-hidden='true' className='size-3.5' />
            </span>
            <span className='min-w-0 break-words'>
                {label}
                {detail && ` · ${detail}`}
            </span>
        </span>
    );
}
