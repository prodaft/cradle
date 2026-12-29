import { DangerZoneDelete } from '@/components/base/danger-zone-delete/danger-zone-delete';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { invalidate, queryKeys } from '@/hooks/query';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

interface TeamDangerZoneProps {
    teamId: string;
    teamName: string;
}

export default function TeamDangerZone({ teamId, teamName }: TeamDangerZoneProps) {
    const router = useRouter();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);

    const deleteTeam = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.DELETE('/teams/{team_id}/', {
                params: { path: { team_id: teamId } },
            });
            if (error) throw { response, error };
        },
        meta: {
            suppressNotification: true,
            invalidateQueries: [
                ...invalidate(...queryKeys.teams.all()),
                { queryKey: queryKeys.access.entityUsers() },
                { queryKey: queryKeys.access.users() },
                { queryKey: queryKeys.entities.details() },
            ],
        },
        onSuccess: () => {
            toast.success('Team deleted');
            router.navigate({ to: '/manage/teams' as any });
        },
    });

    return (
        <>
            <DangerZoneDelete
                label='Delete'
                description='Members lose the access they had through this team. Their direct grants are kept, and entities this team owned become unowned.'
                onClick={() => setIsDeleteOpen(true)}
            />
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={setIsDeleteOpen}
                title={`Delete ${teamName}?`}
                description='This removes the team, its memberships and its entity access. It cannot be undone.'
                onConfirmAsync={() => deleteTeam.mutateAsync()}
                errorTitle='Could not delete team'
            />
        </>
    );
}
