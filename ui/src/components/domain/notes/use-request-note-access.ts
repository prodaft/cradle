import { queryKeys } from '@/hooks/query';
import { readAccessRequestAnswer } from '@/lib/access-requests';
import { fetchClient } from '@services/openapi/client';
import { useMutation, useQueryClient } from '@tanstack/react-query';

export function useRequestNoteAccess() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (noteId: string) =>
            readAccessRequestAnswer(
                await fetchClient.POST('/notes/{note_id}/access/requests/', {
                    params: { path: { note_id: noteId } },
                }),
            ),
        onSuccess: (answer, noteId) => {
            if (answer.sent) return;
            void queryClient.invalidateQueries({
                queryKey: queryKeys.notes.apiDetail(noteId),
            });
            void queryClient.invalidateQueries({ queryKey: queryKeys.notes.apiList() });
        },
    });
}
