import { DIFF_DELETE, DIFF_INSERT, patchFromText } from 'diff-match-patch-es';
import { useMemo } from 'react';
import { RevisionDiff } from '../notes/revision-diff';

/** The note revision a note create/edit event points at, from its ``{"revision": id}`` details. */
export const noteRevisionId = (details: string): string | null => {
    if (!details.startsWith('{')) return null;
    try {
        const parsed: unknown = JSON.parse(details);
        if (parsed && typeof parsed === 'object' && 'revision' in parsed) {
            const revision = (parsed as { revision: unknown }).revision;
            return typeof revision === 'string' ? revision : null;
        }
    } catch {
        // not JSON
    }
    return null;
};

/**
 * A diff-match-patch patch, as note events from before revisions store. Its changes are character-level,
 * so each hunk shows the surrounding text with the inserted and removed characters marked in place.
 */
function LegacyPatch({ patchText }: { patchText: string }) {
    const hunks = useMemo(() => {
        try {
            return patchFromText(patchText).map((hunk) => ({
                header: String(hunk).split('\n')[0] ?? '',
                diffs: hunk.diffs,
            }));
        } catch {
            return null;
        }
    }, [patchText]);

    if (!hunks) {
        return (
            <span className='text-xs text-muted-foreground'>Unable to parse diff</span>
        );
    }
    if (hunks.length === 0) {
        return <span className='text-xs text-muted-foreground'>No changes</span>;
    }
    return (
        <div className='overflow-hidden border border-border bg-background font-mono text-xs leading-5'>
            {hunks.map((hunk, i) => (
                <div key={i}>
                    <div className='bg-muted/60 px-3 text-muted-foreground'>
                        {hunk.header}
                    </div>
                    <div className='px-3 break-all whitespace-pre-wrap text-muted-foreground'>
                        {hunk.diffs.map(([op, text], j) => {
                            // A changed line break is invisible on its own.
                            const shown =
                                op === 0 ? text : text.replaceAll('\n', '↵\n');
                            if (op === DIFF_INSERT) {
                                return (
                                    <ins
                                        key={j}
                                        className='bg-primary/20 text-primary no-underline'
                                    >
                                        {shown}
                                    </ins>
                                );
                            }
                            if (op === DIFF_DELETE) {
                                return (
                                    <del
                                        key={j}
                                        className='bg-destructive/20 text-destructive'
                                    >
                                        {shown}
                                    </del>
                                );
                            }
                            return <span key={j}>{shown}</span>;
                        })}
                    </div>
                </div>
            ))}
        </div>
    );
}

/** An event's details: a note revision's diff, a legacy diff-match-patch patch, or plain text. */
export function EventChanges({
    details,
    contentType,
    objectId,
}: {
    details: string;
    contentType: string;
    objectId: string;
}) {
    const revisionId = noteRevisionId(details);
    if (revisionId && contentType === 'note') {
        return <RevisionDiff noteId={objectId} revisionId={revisionId} />;
    }
    // Note events from before revisions, and their copies on linked entries, store a patch.
    if (details.startsWith('@@ -')) {
        return <LegacyPatch patchText={details} />;
    }
    return (
        <div className='whitespace-pre-wrap break-all text-xs text-muted-foreground'>
            {details}
        </div>
    );
}
