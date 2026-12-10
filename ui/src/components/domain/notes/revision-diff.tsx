import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isLoadFailure, parseQueryError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { $api } from '@services/openapi/client';
import { useMemo } from 'react';

type DiffLineKind = 'add' | 'remove' | 'context' | 'hunk';

interface DiffLine {
    kind: DiffLineKind;
    text: string;
    /** Line number in the old and new version; empty where the line doesn't exist there. */
    oldNumber?: number;
    newNumber?: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Lines of a unified diff, without the ``---``/``+++`` file headers, numbered from the hunk headers. */
function parseUnifiedDiff(diff: string): DiffLine[] {
    const lines: DiffLine[] = [];
    if (!diff) return lines;
    let oldNumber = 0;
    let newNumber = 0;
    for (const line of diff.split('\n')) {
        if (line.startsWith('--- ') || line.startsWith('+++ ')) continue;
        const hunk = HUNK_HEADER.exec(line);
        if (hunk) {
            oldNumber = Number(hunk[1]);
            newNumber = Number(hunk[2]);
            lines.push({ kind: 'hunk', text: line });
        } else if (line.startsWith('+')) {
            lines.push({ kind: 'add', text: line.slice(1), newNumber: newNumber++ });
        } else if (line.startsWith('-')) {
            lines.push({ kind: 'remove', text: line.slice(1), oldNumber: oldNumber++ });
        } else {
            lines.push({
                kind: 'context',
                text: line.slice(1),
                oldNumber: oldNumber++,
                newNumber: newNumber++,
            });
        }
    }
    return lines;
}

const LINE_STYLES: Record<
    DiffLineKind,
    { row: string; sign: string; signClass: string }
> = {
    add: { row: 'bg-primary/10', sign: '+', signClass: 'text-primary' },
    remove: { row: 'bg-destructive/10', sign: '−', signClass: 'text-destructive' },
    context: { row: '', sign: '', signClass: '' },
    hunk: { row: 'bg-muted/60 text-muted-foreground', sign: '', signClass: '' },
};

/** Renders a unified diff (git format) with old and new line numbers, like a code review diff. */
function UnifiedDiff({ diff, className }: { diff: string; className?: string }) {
    const lines = useMemo(() => parseUnifiedDiff(diff), [diff]);

    if (lines.length === 0) {
        return <span className='text-xs text-muted-foreground'>No text changes</span>;
    }

    return (
        <div
            className={cn(
                'overflow-x-auto border border-border bg-background font-mono text-xs leading-5',
                className,
            )}
        >
            <div className='w-max min-w-full'>
                {lines.map((line, i) => {
                    const style = LINE_STYLES[line.kind];
                    return (
                        <div
                            key={i}
                            className={cn(
                                'grid grid-cols-[3rem_3rem_1.5rem_1fr]',
                                style.row,
                            )}
                        >
                            <span className='px-2 text-right text-muted-foreground select-none'>
                                {line.oldNumber}
                            </span>
                            <span className='border-r border-border px-2 text-right text-muted-foreground select-none'>
                                {line.newNumber}
                            </span>
                            <span
                                className={cn(
                                    'text-center select-none',
                                    style.signClass,
                                )}
                                aria-hidden={!style.sign}
                            >
                                {style.sign}
                            </span>
                            <span className='pr-4 whitespace-pre'>
                                {line.text || ' '}
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

/** Fetches and renders the changes a note revision made, relative to the previous one the user can see. */
export function RevisionDiff({
    noteId,
    revisionId,
    baseId,
    className,
}: {
    noteId: string;
    revisionId: string;
    baseId?: string;
    className?: string;
}) {
    const { data, error, failureReason, refetch, isFetching } = $api.useQuery(
        'get',
        '/notes/{note_id}/revisions/{revision_id}/diff/',
        {
            params: {
                path: { note_id: noteId, revision_id: revisionId },
                query: baseId ? { base: baseId } : undefined,
            },
        },
        // Merged revisions keep their id while their content grows, so never trust a cached diff.
        { staleTime: 0, meta: { showErrorToast: false } },
    );

    const loadError = error ?? failureReason;
    if (isLoadFailure(loadError, data)) {
        const { status } = parseQueryError(loadError);
        if (status === 403 || status === 404) {
            return (
                <span className='text-xs text-muted-foreground'>
                    These changes can't be shown: the note was deleted or you can't read
                    it.
                </span>
            );
        }
        return (
            <div className='flex items-center gap-1 text-xs text-muted-foreground'>
                These changes couldn't be loaded.
                <Button
                    variant='link'
                    size='xs'
                    onClick={() => refetch()}
                    disabled={isFetching}
                >
                    {isFetching ? 'Trying again…' : 'Try again'}
                </Button>
            </div>
        );
    }
    if (!data) return <Skeleton className='h-16 w-full' />;
    return <UnifiedDiff diff={data.diff} className={className} />;
}
