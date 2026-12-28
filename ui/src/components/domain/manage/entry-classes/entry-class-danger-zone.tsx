import { DangerZoneDelete } from '@/components/base/danger-zone-delete/danger-zone-delete';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { queryKeys } from '@/hooks/query';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

interface EntryClassDangerZoneProps {
    subtype: string;
}

export default function EntryClassDangerZone({ subtype }: EntryClassDangerZoneProps) {
    const router = useRouter();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);

    const deleteEntryClass = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.DELETE(
                '/entry-classes/{class_subtype}/',
                { params: { path: { class_subtype: subtype } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            suppressNotification: true,
            invalidateQueries: [
                { queryKey: queryKeys.entryClasses.apiList() },
                { queryKey: queryKeys.entryClasses.stream() },
                ...queryKeys.entryLists().map((queryKey) => ({ queryKey })),
            ],
        },
        onSuccess: () => {
            toast.success('Entry class deleted successfully');
            router.navigate({ to: '/manage/entry-classes' as any });
        },
    });

    return (
        <>
            <DangerZoneDelete
                label='Delete'
                description='Entries of this class are removed. Notes are kept but lose their links to them.'
                onClick={() => setIsDeleteOpen(true)}
            />
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={setIsDeleteOpen}
                title={`Delete ${subtype}?`}
                description='This removes the entry class and its entries. It cannot be undone.'
                confirmPhrase={subtype}
                onConfirmAsync={() => deleteEntryClass.mutateAsync()}
                errorTitle='Could not delete entry class'
            />
        </>
    );
}
