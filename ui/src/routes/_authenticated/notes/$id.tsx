import { noteSearchSchema } from '@/components/domain/notes/note-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/notes/$id')({
    staticData: {
        breadcrumb: (match: any) => {
            const id = match?.params?.id;
            return id ? `Note ${id.slice(0, 8)}...` : 'Note';
        },
    },
    validateSearch: noteSearchSchema,
});
