import PageHeader from '@/components/base/page-header/page-header';
import { TooltipHint } from '@/components/custom/tooltip';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { queryKeys } from '@/hooks/query/query-keys';
import { useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { dayEndIso, dayStartIso } from '@/lib/search-query/dates';
import { sortToOrderBy } from '@/lib/search-query/search-schema';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { FilePlus } from 'lucide-react';
import { useMemo } from 'react';
import {
    DEFAULT_ORDER_BY,
    NOTES_SEARCH_SCHEMA,
    NOTES_SEARCH_SCHEMA_NO_FLEETING,
} from './notes-list-search-schema';
import NotesTable, { type NotesTableQueryInput } from './notes-table';

export interface NotesListProps {
    /** Hide title/description/actions (e.g. dashboard entry tabs). */
    hidePageHeader?: boolean;
    /** Scope list to notes linked to this entry (dashboard). */
    linkedToEntryId?: number;
    /** Scope list to notes holding this file or a copy of it (file dashboard). */
    fileId?: string;
}

/**
 * Notes list route: search, filters, and table of notes (full-page or dashboard tab).
 */
export default function NotesList({
    hidePageHeader = false,
    linkedToEntryId,
    fileId,
}: NotesListProps = {}) {
    useDockPanelTab({ title: 'Notes', icon: 'notes' }, !hidePageHeader);
    const router = useRouter();
    const hideFleetingNotes = linkedToEntryId != null;
    const searchSchema = hideFleetingNotes
        ? NOTES_SEARCH_SCHEMA_NO_FLEETING
        : NOTES_SEARCH_SCHEMA;
    const {
        applied: searchState,
        applySearch,
        ...paging
    } = useUrlPagedSearch({ schema: searchSchema });

    const createNote = useMutation({
        mutationFn: async () => {
            const { data, error, response } = await fetchClient.POST('/notes/', {
                body: { content: '' },
            });
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: [{ queryKey: queryKeys.notes.apiList() }],
        },
        onSuccess: (response) => {
            router.navigate({ to: `/notes/${response.id}` });
        },
    });

    const scope = useMemo((): NotesTableQueryInput => {
        const { q, values, dates, sort } = searchState;
        return {
            search: q,
            status: values.status as NotesTableQueryInput['status'],
            author: values.author?.[0],
            editor: values.editor?.[0],
            created_at_gte: dayStartIso(dates.created?.after),
            created_at_lte: dayEndIso(dates.created?.before),
            updated_at_gte: dayStartIso(dates.updated?.after),
            updated_at_lte: dayEndIso(dates.updated?.before),
            order_by: sortToOrderBy(sort, searchSchema) ?? DEFAULT_ORDER_BY,
            ...(linkedToEntryId != null
                ? {
                      linked_to: linkedToEntryId,
                      linked_to_exact_match: true as const,
                  }
                : {}),
            ...(fileId != null ? { file: fileId } : {}),
        };
    }, [searchState, searchSchema, linkedToEntryId, fileId]);

    const isCreating = createNote.isPending;

    return (
        <div className='w-full h-full flex flex-col space-y-4'>
            {!hidePageHeader && (
                <PageHeader
                    title='All Notes'
                    description='Search & Manage Your Notes'
                    actions={
                        <TooltipHint label='Create new note' shortcut='Ctrl+N'>
                            <Button
                                onClick={() => createNote.mutate()}
                                variant='default'
                                disabled={isCreating}
                            >
                                {isCreating ? (
                                    <>
                                        <Spinner />
                                        New Note
                                    </>
                                ) : (
                                    <>
                                        <FilePlus />
                                        New Note
                                    </>
                                )}
                            </Button>
                        </TooltipHint>
                    }
                />
            )}

            <div className={hidePageHeader ? undefined : 'px-4'}>
                <NotesTable
                    scope={scope}
                    paging={paging}
                    onCreateNote={hidePageHeader ? null : () => createNote.mutate()}
                    hideFleetingNotes={hideFleetingNotes}
                    search={{ value: searchState, onApply: applySearch }}
                />
            </div>
        </div>
    );
}
