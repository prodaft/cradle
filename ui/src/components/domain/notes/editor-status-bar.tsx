import { TooltipHint } from '@/components/custom/tooltip';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Spinner } from '@/components/ui/spinner';
import { pluralize } from '@/lib/utils';
import {
    CaretUpIcon,
    CheckIcon,
    CircleDashedIcon,
    WarningIcon,
    WifiHighIcon,
    WifiSlashIcon,
    XCircleIcon,
} from '@phosphor-icons/react';
import type { components } from '@services/openapi/schema';
import upperFirst from 'lodash/upperFirst';
import { type ReactNode, type Ref, useState } from 'react';
import type { ConnectionNotice } from './connection-toast';

type NoteProcessingStatus = components['schemas']['NoteRetrieve']['status'];
type SaveStatus = 'empty' | 'saving' | 'error' | 'unsaved' | 'saved';
export type VimMode = 'normal' | 'insert' | 'visual' | 'replace';
type SyncIndicator = 'live' | ConnectionNotice;
export type TextCounts = { words: number; chars: number };

export function getSaveStatus(
    markdownContent: string,
    isSaving: boolean,
    isDirty: boolean,
    hasSaveError: boolean,
): SaveStatus {
    if (!markdownContent || markdownContent.trim().length === 0) {
        return 'empty';
    }
    if (isSaving) {
        return 'saving';
    }
    if (isDirty && hasSaveError) {
        return 'error';
    }
    if (isDirty) {
        return 'unsaved';
    }
    return 'saved';
}

export function countText(text: string): TextCounts {
    return {
        words: text.trim().split(/\s+/).filter(Boolean).length,
        chars: text.length,
    };
}

export function formatNoteStatusLabel(
    status: NoteProcessingStatus | undefined,
): string {
    if (!status) return '—';
    return upperFirst(status);
}

// The footer is a size container: below 40rem chars and a healthy Live drop,
// below 28rem words drop and labels collapse to icons.
const HIDE_NARROW = '@max-[40rem]:hidden';
const HIDE_TINY = '@max-[28rem]:hidden';

// The red chips darken while what they open is showing; the destructive Button has no open look.
const CHIP_OPEN =
    'aria-expanded:bg-destructive/20 dark:aria-expanded:bg-destructive/30';

const VIM_MODE_CLASS: Record<VimMode, string> = {
    normal: 'bg-muted text-foreground',
    insert: 'bg-primary text-primary-foreground',
    visual: 'bg-info text-background',
    replace: 'bg-destructive text-background',
};

const LIVE_STATUS: Record<
    SyncIndicator,
    { label: string; tooltip: string; icon: ReactNode }
> = {
    live: {
        label: 'Live',
        tooltip: 'Connected. Edits sync with collaborators.',
        icon: <WifiHighIcon className='size-3.5 text-success' weight='bold' />,
    },
    offline: {
        label: 'Reconnecting',
        tooltip: 'Lost connection. Reconnecting…',
        icon: <Spinner className='size-3.5 text-warning' />,
    },
    paused: {
        label: 'Sync paused',
        tooltip:
            'Connection lost with unsaved changes. They will save when it returns.',
        icon: <WarningIcon className='size-3.5 text-warning' weight='bold' />,
    },
    unreachable: {
        label: 'Offline',
        tooltip: "Can't reach the server. Editing is unavailable until it connects.",
        icon: <WifiSlashIcon className='size-3.5 text-destructive' weight='bold' />,
    },
};

const SAVE_STATUS: Record<
    Exclude<SaveStatus, 'error'>,
    { label: string; dot: string; text?: string; hint?: string }
> = {
    saved: { label: 'Saved', dot: 'bg-success' },
    saving: {
        label: 'Saving…',
        dot: 'bg-info animate-pulse',
        text: 'text-info',
    },
    unsaved: { label: 'Unsaved', dot: 'bg-muted-foreground' },
    empty: { label: 'Empty', dot: 'bg-border', hint: 'Cannot save empty note' },
};

function noteStatusIcon(status: NoteProcessingStatus | undefined): ReactNode {
    switch (status) {
        case 'healthy':
            return <CheckIcon className='size-3.5 text-success' weight='bold' />;
        case 'processing':
            return <Spinner className='size-3.5 text-info' />;
        case 'warning':
            return <WarningIcon className='size-3.5 text-warning' weight='bold' />;
        case 'invalid':
            return <XCircleIcon className='size-3.5 text-destructive' weight='bold' />;
        default:
            return <CircleDashedIcon className='size-3.5' weight='bold' />;
    }
}

function Divider() {
    return <span aria-hidden className='mx-2.5 h-3.5 w-px shrink-0 bg-border' />;
}

function Count({ value, unit }: { value: number; unit: string }) {
    return (
        <span>
            <span className='text-foreground'>{value.toLocaleString()}</span> {unit}
        </span>
    );
}

// A save error stays in the footer: the chip opens the full message and the resolve action.
function SaveErrorPopover({
    error,
    onResolve,
}: {
    error?: string | null;
    onResolve?: () => void;
}) {
    const [open, setOpen] = useState(false);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    <Button
                        variant='destructive'
                        size='xs'
                        className={CHIP_OPEN}
                        data-testid='save-status-dot'
                        data-state='error'
                    />
                }
            >
                <WarningIcon className='size-3.5' weight='bold' />
                Not saved
                <CaretUpIcon className={HIDE_TINY} weight='bold' />
            </PopoverTrigger>
            <PopoverContent side='top' align='end' sideOffset={6} className='w-80'>
                <div className='flex items-start gap-2'>
                    <WarningIcon
                        className='size-4 shrink-0 mt-px text-destructive'
                        weight='bold'
                    />
                    <div className='flex min-w-0 flex-col gap-1'>
                        <span className='font-semibold'>Not saved</span>
                        {error && (
                            <span className='break-words text-muted-foreground'>
                                {error}
                            </span>
                        )}
                    </div>
                </div>
                {onResolve && (
                    <div className='flex justify-end border-t border-border pt-2'>
                        <Button
                            variant='link'
                            size='xs'
                            onClick={() => {
                                setOpen(false);
                                onResolve();
                            }}
                        >
                            Resolve
                        </Button>
                    </div>
                )}
            </PopoverContent>
            <span role='alert' className='sr-only'>
                {error ? `Not saved: ${error}` : 'Not saved'}
            </span>
        </Popover>
    );
}

// An invalid note is saved but not processed; the chip opens the issues panel above the footer.
function NoteIssuesToggle({
    ref,
    count,
    open,
    panelId,
    onToggle,
}: {
    ref: Ref<HTMLButtonElement>;
    count: number;
    open: boolean;
    panelId: string;
    onToggle: () => void;
}) {
    return (
        <Button
            ref={ref}
            variant='destructive'
            size='xs'
            onClick={onToggle}
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            aria-label={`Note status: Invalid, ${pluralize(count, 'invalid link')}`}
            className={CHIP_OPEN}
        >
            <XCircleIcon className='size-3.5' weight='bold' />
            {count}
            <span className={HIDE_TINY}>
                {count === 1 ? 'invalid link' : 'invalid links'}
            </span>
            <CaretUpIcon
                className={`transition-transform ${open ? 'rotate-180' : ''} ${HIDE_TINY}`}
                weight='bold'
            />
        </Button>
    );
}

interface EditorStatusBarProps {
    counts: TextCounts;
    selection: TextCounts | null;
    vimMode: VimMode | null;
    liveStatus: SyncIndicator | null;
    saveStatus: SaveStatus;
    saveError?: string | null;
    onSaveErrorClick?: () => void;
    noteStatus?: NoteProcessingStatus;
    noteStatusDescription: string;
    noteIssueCount: number;
    issuesOpen: boolean;
    issuesPanelId: string;
    issuesToggleRef: Ref<HTMLButtonElement>;
    onIssuesToggle: () => void;
}

export function EditorStatusBar({
    counts,
    selection,
    vimMode,
    liveStatus,
    saveStatus,
    saveError,
    onSaveErrorClick,
    noteStatus,
    noteStatusDescription,
    noteIssueCount,
    issuesOpen,
    issuesPanelId,
    issuesToggleRef,
    onIssuesToggle,
}: EditorStatusBarProps) {
    const live = liveStatus ? LIVE_STATUS[liveStatus] : null;
    return (
        <footer className='@container flex-none border-t border-border text-muted-foreground text-xs font-mono tabular-nums'>
            <div className='flex h-8 items-center justify-between gap-3 pl-2 pr-3'>
                <div className='flex min-w-0 items-center gap-3 whitespace-nowrap'>
                    {vimMode && (
                        <span
                            className={`inline-flex h-4.5 w-15 @max-[28rem]:w-9 shrink-0 items-center justify-center rounded-sm text-[0.65625rem] font-semibold tracking-wider uppercase ${VIM_MODE_CLASS[vimMode]}`}
                            aria-label={`Vim ${vimMode} mode`}
                        >
                            <span className={HIDE_TINY}>{vimMode}</span>
                            <span className='hidden @max-[28rem]:inline'>
                                {vimMode.slice(0, 3)}
                            </span>
                        </span>
                    )}
                    <span className={HIDE_TINY}>
                        {/* A selection swaps in its own count. */}
                        <Count value={(selection ?? counts).words} unit='words' />
                    </span>
                    <span className={HIDE_NARROW}>
                        <Count value={(selection ?? counts).chars} unit='chars' />
                    </span>
                </div>

                <div className='flex shrink-0 items-center whitespace-nowrap'>
                    {live && (
                        <span
                            className={`inline-flex items-center ${liveStatus === 'live' ? HIDE_NARROW : ''}`}
                        >
                            <TooltipHint label={live.tooltip}>
                                <span
                                    className='inline-flex items-center gap-1.5 cursor-default'
                                    aria-label={live.label}
                                >
                                    {live.icon}
                                    <span className={HIDE_TINY}>{live.label}</span>
                                </span>
                            </TooltipHint>
                            <Divider />
                        </span>
                    )}
                    {saveStatus === 'error' ? (
                        <SaveErrorPopover
                            error={saveError}
                            onResolve={onSaveErrorClick}
                        />
                    ) : (
                        <TooltipHint
                            label={SAVE_STATUS[saveStatus].hint}
                            disabled={!SAVE_STATUS[saveStatus].hint}
                        >
                            <span
                                className='inline-flex items-center gap-1.5'
                                data-testid='save-status-dot'
                                data-state={saveStatus}
                            >
                                <span
                                    className={`size-1.5 rounded-full shrink-0 ${SAVE_STATUS[saveStatus].dot}`}
                                />
                                <span className={SAVE_STATUS[saveStatus].text}>
                                    {SAVE_STATUS[saveStatus].label}
                                </span>
                            </span>
                        </TooltipHint>
                    )}
                    <Divider />
                    {noteIssueCount > 0 ? (
                        <NoteIssuesToggle
                            count={noteIssueCount}
                            open={issuesOpen}
                            ref={issuesToggleRef}
                            panelId={issuesPanelId}
                            onToggle={onIssuesToggle}
                        />
                    ) : (
                        <TooltipHint label={noteStatusDescription}>
                            <span
                                className='inline-flex items-center gap-1.5'
                                aria-label={noteStatusDescription}
                            >
                                {noteStatusIcon(noteStatus)}
                                <span className={HIDE_TINY}>
                                    {formatNoteStatusLabel(noteStatus)}
                                </span>
                            </span>
                        </TooltipHint>
                    )}
                </div>
            </div>
        </footer>
    );
}
