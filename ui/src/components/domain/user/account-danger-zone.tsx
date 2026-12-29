import { DangerZoneDelete } from '@/components/base/danger-zone-delete/danger-zone-delete';
import PasswordConfirmField from '@/components/domain/user/password-confirm-field';
import ActionErrorAlert from '@/components/feedback/action-error-alert';
import SectionLoadError from '@/components/feedback/section-load-error';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useAuthActions } from '@/hooks/auth/use-auth';
import { useAsRef } from '@/hooks/use-as-ref';
import { parseAPIError } from '@/lib/api';
import { $api, fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';

interface AccountDangerZoneProps {
    target?: string;
}

const DELETE_FAILED = 'Could not delete account';

export default function AccountDangerZone({ target = 'me' }: AccountDangerZoneProps) {
    const { logOut } = useAuthActions();
    const router = useRouter();

    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const isDeleteOpenRef = useAsRef(isDeleteOpen);
    useEffect(
        () => () => {
            isDeleteOpenRef.current = false;
        },
        [isDeleteOpenRef],
    );
    const [confirmText, setConfirmText] = useState('');
    const [password, setPassword] = useState('');
    const [deleteError, setDeleteError] = useState<string | null>(null);

    const confirmId = useId();

    const {
        data: currentUser,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useQuery(
        'get',
        '/users/{user_id}/',
        { params: { path: { user_id: target } } },
        { enabled: !!target },
    );
    const loadError = error ?? failureReason;

    const { mutate: deleteAccount, isPending } = useMutation({
        mutationFn: async ({ id, password }: { id: string; password?: string }) => {
            const { error, response } = await fetchClient.DELETE('/users/{user_id}/', {
                params: { path: { user_id: id } },
                ...(password && { body: { password } }),
            } as { params: { path: { user_id: string } } });
            if (error) throw { response, error };
        },
        meta: { suppressNotification: true },
        onMutate: () => setDeleteError(null),
        onError: async (err) => {
            const message = (await parseAPIError(err)).detail;
            if (isDeleteOpenRef.current) setDeleteError(message);
            else toast.error(DELETE_FAILED, { description: message });
        },
        onSuccess: async () => {
            await logOut();
            router.navigate({ to: '/login', replace: true });
        },
    });

    if (!currentUser) {
        return loadError ? (
            <SectionLoadError
                title="Couldn't load your account"
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
            />
        ) : null;
    }

    const passwordRequired = currentUser.has_password ?? false;
    const isDeleteAllowed = passwordRequired
        ? password.length > 0
        : confirmText === 'DELETE';

    return (
        <>
            <DangerZoneDelete
                label='Delete Account'
                description='Permanently remove account and data'
                onClick={() => setIsDeleteOpen(true)}
            />

            <AlertDialog
                open={isDeleteOpen}
                onOpenChange={(open) => {
                    setIsDeleteOpen(open);
                    if (!open) {
                        setConfirmText('');
                        setPassword('');
                        setDeleteError(null);
                    }
                }}
            >
                <AlertDialogContent className='sm:max-w-md'>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete Account</AlertDialogTitle>
                        <AlertDialogDescription>
                            Your account, uploaded files, snippets and activity history
                            will be permanently deleted. Your notes and digests stay,
                            without an owner. This action cannot be undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <FieldGroup className='gap-4'>
                        {passwordRequired ? (
                            <PasswordConfirmField
                                value={password}
                                onChange={setPassword}
                                disabled={isPending}
                            />
                        ) : (
                            <Field>
                                <FieldLabel htmlFor={confirmId}>
                                    Type below to confirm
                                </FieldLabel>
                                <Input
                                    id={confirmId}
                                    type='text'
                                    placeholder='Type "DELETE" to confirm'
                                    value={confirmText}
                                    onChange={(e) => setConfirmText(e.target.value)}
                                    disabled={isPending}
                                />
                            </Field>
                        )}
                        {deleteError && (
                            <ActionErrorAlert
                                title={DELETE_FAILED}
                                message={deleteError}
                            />
                        )}
                    </FieldGroup>
                    <AlertDialogFooter>
                        <AlertDialogCancel variant='outline' size='sm'>
                            Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                            variant='destructive'
                            size='sm'
                            onClick={() => {
                                if (currentUser.id && !isPending)
                                    deleteAccount({
                                        id: currentUser.id,
                                        password: passwordRequired
                                            ? password
                                            : undefined,
                                    });
                            }}
                            disabled={!isDeleteAllowed}
                            aria-busy={isPending}
                        >
                            {isPending && <Spinner />}
                            Delete
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
