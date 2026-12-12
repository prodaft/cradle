import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import SetUserPasswordDialog from '@/components/domain/manage/users/dialogs/set-password-dialog';
import { Button } from '@/components/ui/button';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { useAuthActions } from '@/hooks/auth/use-auth';
import { queryKeys } from '@/hooks/query';
import { $api, fetchClient } from '@services/openapi/client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

interface UserManagementActionsProps {
    userId: string;
}

export default function UserManagementActions({ userId }: UserManagementActionsProps) {
    const router = useRouter();
    const { setTokensDirectly } = useAuthActions();
    const queryClient = useQueryClient();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [isSetPasswordOpen, setIsSetPasswordOpen] = useState(false);

    const { data: user } = $api.useQuery(
        'get',
        '/users/{user_id}/',
        { params: { path: { user_id: userId } } },
        { enabled: !!userId },
    );

    const simulateSession = useMutation({
        mutationFn: async () => {
            const { data, error, response } = await fetchClient.POST(
                '/users/{user_id}/simulate/',
                { params: { path: { user_id: userId } } },
            );
            if (error) throw { response, error };
            return data;
        },
        onSuccess: (res) => {
            setTokensDirectly({
                accessExpiresAt: new Date(res.access_expires_at),
                refreshExpiresAt: new Date(res.refresh_expires_at),
                role: res.role,
                user_id: res.user_id,
            });
            router.navigate({ to: '/', replace: true });
        },
    });

    const sendConfirmationEmail = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.POST(
                '/users/{user_id}/email/confirmation/',
                { params: { path: { user_id: userId } } },
            );
            if (error) throw { response, error };
        },
        meta: { successMessage: 'Email confirmation sent successfully' },
    });

    const sendPasswordReset = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.POST(
                '/users/{user_id}/password/reset/',
                { params: { path: { user_id: userId } } },
            );
            if (error) throw { response, error };
        },
        meta: { successMessage: 'Password reset email sent successfully' },
    });

    const deleteUser = useMutation({
        mutationFn: async () => {
            const { data, error, response } = await fetchClient.DELETE(
                '/users/{user_id}/',
                { params: { path: { user_id: userId } } },
            );
            if (error) throw { response, error };
            return data;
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
            <section id='admin-actions'>
                <div className='flex flex-col gap-4'>
                    <FieldGroup className='gap-4'>
                        {user && user.role !== 'admin' && (
                            <>
                                <Field orientation='responsive'>
                                    <FieldContent>
                                        <FieldLabel className='text-sm block'>
                                            Simulate Session
                                        </FieldLabel>
                                        <FieldDescription>
                                            Jump into a session for this user
                                        </FieldDescription>
                                    </FieldContent>
                                    <Button
                                        type='button'
                                        variant='outline'
                                        size='sm'
                                        className='self-start md:self-center'
                                        onClick={() => simulateSession.mutate()}
                                        disabled={simulateSession.isPending}
                                    >
                                        Simulate
                                    </Button>
                                </Field>

                                <Separator />
                            </>
                        )}

                        <Field orientation='responsive'>
                            <FieldContent>
                                <FieldLabel className='text-sm block'>
                                    Email Confirmation
                                </FieldLabel>
                                <FieldDescription>
                                    Send email verification to user
                                </FieldDescription>
                            </FieldContent>
                            <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                className='self-start md:self-center'
                                onClick={() => sendConfirmationEmail.mutate()}
                            >
                                Send Email
                            </Button>
                        </Field>

                        <Separator />

                        <Field orientation='responsive'>
                            <FieldContent>
                                <FieldLabel className='text-sm block'>
                                    Password Reset
                                </FieldLabel>
                                <FieldDescription>
                                    Send password reset email
                                </FieldDescription>
                            </FieldContent>
                            <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                className='self-start md:self-center'
                                onClick={() => sendPasswordReset.mutate()}
                            >
                                Send Reset
                            </Button>
                        </Field>

                        <Separator />

                        <Field orientation='responsive'>
                            <FieldContent>
                                <FieldLabel className='text-sm block'>
                                    Password
                                </FieldLabel>
                                <FieldDescription>
                                    Change the password for this user
                                </FieldDescription>
                            </FieldContent>
                            <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                className='self-start md:self-center'
                                onClick={() => setIsSetPasswordOpen(true)}
                            >
                                Change
                            </Button>
                        </Field>

                        <Separator />

                        <Field orientation='responsive'>
                            <FieldContent>
                                <FieldLabel className='text-sm block'>
                                    Delete
                                </FieldLabel>
                                <FieldDescription>
                                    Permanently remove this user's account
                                </FieldDescription>
                            </FieldContent>
                            <Button
                                type='button'
                                variant='destructive'
                                size='sm'
                                className='self-start md:self-center'
                                onClick={() => setIsDeleteOpen(true)}
                            >
                                Delete
                            </Button>
                        </Field>
                    </FieldGroup>
                </div>
            </section>
            {user?.id && (
                <SetUserPasswordDialog
                    open={isSetPasswordOpen}
                    onOpenChange={setIsSetPasswordOpen}
                    userId={user.id}
                    onSuccess={() => {
                        queryClient.invalidateQueries({
                            queryKey: queryKeys.users.apiDetails(),
                        });
                    }}
                />
            )}
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={setIsDeleteOpen}
                description="This user's account, uploaded files, snippets and activity history will be permanently deleted. Notes they wrote stay, without an author. This action cannot be undone."
                confirmPhrase={user?.username || 'DELETE'}
                onConfirmAsync={() => deleteUser.mutateAsync()}
                errorTitle='Could not delete user'
            />
        </>
    );
}
