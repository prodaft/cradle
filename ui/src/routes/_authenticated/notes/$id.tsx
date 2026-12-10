import { noteSearchSchema } from '@/components/domain/notes/note-search-schema';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/notes/$id')({
    validateSearch: noteSearchSchema,
});
