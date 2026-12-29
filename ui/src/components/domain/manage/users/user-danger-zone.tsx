import { DangerZoneDelete } from '@/components/base/danger-zone-delete/danger-zone-delete';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { queryKeys } from '@/hooks/query';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

interface UserDangerZoneProps {
    userId: string;
    username?: string;
}

export default function UserDangerZone({ userId, username }: UserDangerZoneProps) {
    const router = useRouter();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);

    const deleteUser = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.DELETE('/users/{user_id}/', {
                params: { path: { user_id: userId } },
            });
            if (error) throw { response, error };
        },
        meta: {
            suppressNotification: true,
            invalidateQueries: [{ queryKey: queryKeys.users.apiList() }],
        },
        onSuccess: () => {
            toast.success('User deleted successfully');
            router.navigate({ to: '/manage/users' } as any);
        },
    });

    return (
        <>
            <DangerZoneDelete
                label='Delete'
                description="Permanently remove this user's account"
                onClick={() => setIsDeleteOpen(true)}
            />
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={setIsDeleteOpen}
                description="This user's account, uploaded files, snippets and activity history will be permanently deleted. Their notes and digests stay, without an owner. This action cannot be undone."
                confirmPhrase={username || 'DELETE'}
                onConfirmAsync={() => deleteUser.mutateAsync()}
                errorTitle='Could not delete user'
            />
        </>
    );
}
