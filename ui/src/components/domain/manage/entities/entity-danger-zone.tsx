import { DangerZoneDelete } from '@/components/base/danger-zone-delete/danger-zone-delete';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { queryKeys } from '@/hooks/query';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

interface EntityDangerZoneProps {
    entityId: number;
    /** The entity as `subtype:name`. */
    entityName: string;
}

export default function EntityDangerZone({
    entityId,
    entityName,
}: EntityDangerZoneProps) {
    const router = useRouter();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);

    const deleteEntity = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.DELETE(
                '/entities/{entity_id}/',
                { params: { path: { entity_id: entityId } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            suppressNotification: true,
            invalidateQueries: queryKeys.entryLists().map((queryKey) => ({ queryKey })),
        },
        onSuccess: () => {
            toast.success('Entity deleted successfully');
            router.navigate({ to: '/manage/entities' as any });
        },
    });

    return (
        <>
            <DangerZoneDelete
                label='Delete'
                description='Related notes are kept, but their links to this entity are removed.'
                onClick={() => setIsDeleteOpen(true)}
            />
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={setIsDeleteOpen}
                title={`Delete ${entityName}?`}
                description='This keeps related notes but removes the links to this entity. It cannot be undone.'
                confirmPhrase={entityName}
                onConfirmAsync={() => deleteEntity.mutateAsync()}
                errorTitle='Could not delete entity'
            />
        </>
    );
}
