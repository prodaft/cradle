import { noteSearchSchema } from '@/components/domain/notes/note-search-schema';
import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';

const NoteViewer = lazy(() => import('@/components/domain/notes/note-viewer'));

export const Route = createFileRoute('/_authenticated/notes/$id')({
    staticData: {
        breadcrumb: (match: any) => {
            const id = match?.params?.id;
            return id ? `Note ${id.slice(0, 8)}...` : 'Note';
        },
    },
    validateSearch: noteSearchSchema,
    component: NoteViewer,
});
