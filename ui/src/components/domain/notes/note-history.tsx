import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { TooltipHint } from '@/components/custom/tooltip';
import HistoryTable, {
    type OmittableColumn,
    type Shown,
} from '@/components/domain/history/history-table';
import { Button } from '@/components/ui/button';
import { apiKey, invalidate, queryKeys } from '@/hooks/query/query-keys';
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

interface NoteHistoryProps {
    noteId: string;
    /** content_hash of the note as it is now, to mark the edits that made the current version. */
    currentContentHash?: string;
    isWritable: boolean;
}

// The note's own history needs no column naming the object or repeating "This note".
const OMITTED_COLUMNS: OmittableColumn[] = ['object', 'subject'];

/**
 * A note's history: everything recorded on it, newest first (edits, opens, sharing, publishing). An edit
 * expands to the diff of the version it made, and can restore that version.
 */
export default function NoteHistory({
    noteId,
    currentContentHash,
    isWritable,
}: NoteHistoryProps) {
    const [restoreTarget, setRestoreTarget] = useState<string | null>(null);

    // The newest version the user can see is current while the note still has its content.
    const { data: newest } = $api.useQuery(
        'get',
        '/notes/{note_id}/revisions/',
        { params: { path: { note_id: noteId }, query: { page_size: 1 } } },
        { staleTime: 0, select: (data) => data.results?.[0] },
    );
    const currentId =
        newest && newest.content_hash === currentContentHash ? newest.id : undefined;

    const restore = useMutation({
        mutationFn: async (revisionId: string) => {
            const { data, error, response } = await fetchClient.POST(
                '/notes/{note_id}/revisions/{revision_id}/restore/',
                { params: { path: { note_id: noteId, revision_id: revisionId } } },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: invalidate(
                queryKeys.notes.apiDetail(noteId),
                queryKeys.notes.apiList(),
                apiKey('/history/'),
                apiKey('/notes/{note_id}/revisions/'),
            ),
            successMessage: 'Version restored.',
        },
    });

    const renderActions = useCallback(
        (shown: Shown) => {
            const revisionId = shown.revision;
            if (!revisionId) return null;
            if (revisionId === currentId || !isWritable) return null;
            return (
                <TooltipHint label='Restore this version'>
                    <Button
                        variant='ghost'
                        size='icon-sm'
                        className='text-muted-foreground hover:text-primary'
                        aria-label='Restore this version'
                        onClick={(event) => {
                            event.stopPropagation();
                            setRestoreTarget(revisionId);
                        }}
                        disabled={restore.isPending}
                        data-testid='restore-revision-btn'
                    >
                        <ArrowCounterClockwiseIcon weight='bold' aria-hidden='true' />
                    </Button>
                </TooltipHint>
            );
        },
        [currentId, isWritable, restore.isPending],
    );

    return (
        <>
            <HistoryTable
                contentType='note'
                objectId={noteId}
                omitColumns={OMITTED_COLUMNS}
                renderActions={renderActions}
                currentRevision={currentId}
            />
            <ConfirmDialog
                open={restoreTarget !== null}
                onOpenChange={(open) => !open && setRestoreTarget(null)}
                title='Restore this version?'
                description='The note will be replaced with the version this edit made. Its current content stays in the history.'
                confirmLabel='Restore'
                variant='default'
                onConfirm={() => restoreTarget && restore.mutate(restoreTarget)}
            />
        </>
    );
}
