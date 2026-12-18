import { TooltipHint } from '@/components/custom/tooltip';
import { cn } from '@/lib/utils';
import startCase from 'lodash/startCase';
import type { ComponentProps, ReactNode } from 'react';
import type { StatusType } from './status-icon';

type Tone = 'warning' | 'destructive' | 'info' | 'neutral';

/** Statuses that need attention; anything missing here (healthy, done, active...) renders nothing. */
const TONE: Partial<Record<StatusType, Tone>> = {
    warning: 'warning',
    invalid: 'destructive',
    error: 'destructive',
    processing: 'info',
    working: 'info',
    waiting: 'neutral',
    fleeting: 'neutral',
    inactive: 'neutral',
};

const TONE_VAR: Record<Tone, string> = {
    warning: '[--tag:var(--warning)]',
    destructive: '[--tag:var(--destructive)]',
    info: '[--tag:var(--info)]',
    neutral: '[--tag:var(--muted-foreground)]',
};

/*
 * 12% tint of the tone behind the tone-colored text. In light mode the text is pulled 15%
 * toward --foreground: pure tone text on its own tint is ~3.9:1 there, the mix clears 5:1.
 */
const TAG_CLASS =
    'inline-flex h-4.5 shrink-0 items-center gap-1 px-1.5 text-[0.6875rem] font-medium whitespace-nowrap bg-(color:--tag)/12 text-[color:color-mix(in_oklab,var(--tag)_85%,var(--foreground))] dark:text-(color:--tag)';

interface TagProps {
    tone: Tone;
    /** Tooltip text (newlines are kept); no tooltip when empty. */
    detail?: string | null;
    side?: ComponentProps<typeof TooltipHint>['side'];
    children: ReactNode;
}

/** Small tinted tag shown after a row's title, with an optional tooltip. */
export function Tag({ tone, detail, side, children }: TagProps) {
    const tag = <span className={cn(TAG_CLASS, TONE_VAR[tone])}>{children}</span>;
    if (!detail) return tag;

    return (
        <TooltipHint label={detail} side={side} contentClassName='whitespace-pre-line'>
            {tag}
        </TooltipHint>
    );
}

interface StatusTagProps {
    status?: StatusType | null;
    /** Tooltip text, e.g. an error message. */
    detail?: string | null;
    side?: ComponentProps<typeof TooltipHint>['side'];
}

/**
 * Status tag for a row title. Only statuses that need attention show one, so healthy
 * rows stay quiet and problems are the only thing that stands out.
 */
export function StatusTag({ status, detail, side }: StatusTagProps) {
    const tone = status ? TONE[status] : undefined;
    if (!status || !tone) return null;

    return (
        <Tag tone={tone} detail={detail} side={side}>
            {startCase(status)}
        </Tag>
    );
}
