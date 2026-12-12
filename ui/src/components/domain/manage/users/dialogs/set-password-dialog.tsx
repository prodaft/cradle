import { PasswordInput } from '@/components/custom/password-input';
import { TooltipHint } from '@/components/custom/tooltip';
import PasswordConfirmField from '@/components/domain/user/password-confirm-field';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import {
    Field,
    FieldDescription,
    FieldError,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { InputGroupButton } from '@/components/ui/input-group';
import { setFormFieldErrors } from '@/lib/api';
import { generatePassword } from '@/lib/password';
import { zodResolver } from '@hookform/resolvers/zod';
import { DiceSixIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import * as z from 'zod';

const adminSetPasswordSchema = z
    .object({
        newPassword: z
            .string()
            .min(12, { error: 'Password must be at least 12 characters' })
            .regex(/[0-9]/, { error: 'Password must contain at least 1 digit' })
            .regex(/[A-Z]/, {
                error: 'Password must contain at least 1 uppercase letter',
            })
            .regex(/[^a-zA-Z0-9]/, {
                error: 'Password must contain at least 1 special character',
            }),
        confirmNewPassword: z
            .string()
            .min(1, { error: 'Please confirm your new password' }),
    })
    .refine((data) => data.newPassword === data.confirmNewPassword, {
        error: 'New passwords do not match',
        path: ['confirmNewPassword'],
    });

type FormData = z.infer<typeof adminSetPasswordSchema>;

/**
 * SetUserPasswordDialog component props
 */
interface SetUserPasswordDialogProps {
    /** Whether the dialog is open */
    open: boolean;
    /** Callback when dialog open state changes */
    onOpenChange: (open: boolean) => void;
    /** User ID of the user whose password is being set */
    userId: string;
    /** Optional callback when password is successfully set */
    onSuccess?: () => void;
}

/**
 * SetUserPasswordDialog component - allows admins to set a password for another user
 * without requiring the old password.
 *
 * @example
 * ```tsx
 * const [open, setOpen] = useState(false);
 * <SetUserPasswordDialog open={open} onOpenChange={setOpen} userId="user-id" />
 * ```
 */
export default function SetUserPasswordDialog({
    open,
    onOpenChange,
    userId,
    onSuccess,
}: SetUserPasswordDialogProps): React.JSX.Element {
    const [isPasswordVisible, setIsPasswordVisible] = useState(false);
    const [isConfirmPasswordVisible, setIsConfirmPasswordVisible] = useState(false);
    const [adminPassword, setAdminPassword] = useState('');

    const { data: currentUser } = $api.useQuery(
        'get',
        '/users/me/',
        {},
        { enabled: open, meta: { suppressNotification: true } },
    );
    const isStepUpRequired = currentUser?.has_password ?? false;

    const form = useForm<FormData>({
        resolver: zodResolver(adminSetPasswordSchema),
        defaultValues: {
            newPassword: '',
            confirmNewPassword: '',
        },
    });

    const setUserPassword = useMutation({
        mutationFn: async (newPassword: string) => {
            const { error, response } = await fetchClient.POST(
                '/users/{user_id}/password/',
                {
                    params: { path: { user_id: userId } },
                    body: {
                        new_password: newPassword,
                        ...(isStepUpRequired ? { password: adminPassword } : {}),
                    },
                },
            );
            if (error) throw { response, error };
        },
        meta: {
            successMessage:
                'Password updated. The user has been signed out everywhere.',
        },
        onError: (error) => setFormFieldErrors(error, form.setError, ['newPassword']),
        onSuccess: () => {
            form.reset();
            if (onSuccess) {
                onSuccess();
            }
            onOpenChange(false);
        },
    });

    useEffect(() => {
        if (!open) {
            form.reset();
            setAdminPassword('');
            setIsPasswordVisible(false);
            setIsConfirmPasswordVisible(false);
        }
    }, [open, form]);

    const handleGeneratePassword = () => {
        const password = generatePassword();
        form.setValue('newPassword', password, { shouldValidate: true });
        form.setValue('confirmNewPassword', password, { shouldValidate: true });
        setIsPasswordVisible(true);
    };

    const onSubmit = async (data: FormData) => {
        setUserPassword.mutate(data.newPassword);
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className='sm:max-w-md'>
                <form onSubmit={form.handleSubmit(onSubmit)}>
                    <DialogHeader>
                        <DialogTitle>Change Password</DialogTitle>
                        <DialogDescription>
                            Change the password for this user. The user will need to use
                            this password to sign in, and all of their sessions will be
                            signed out.
                        </DialogDescription>
                    </DialogHeader>
                    <FieldGroup className='gap-4 py-4'>
                        <Controller
                            name='newPassword'
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor={field.name}>
                                        New Password
                                    </FieldLabel>
                                    <PasswordInput
                                        {...field}
                                        id={field.name}
                                        placeholder='Enter new password'
                                        aria-invalid={fieldState.invalid}
                                        disabled={setUserPassword.isPending}
                                        visible={isPasswordVisible}
                                        onVisibleChange={setIsPasswordVisible}
                                        actions={
                                            <TooltipHint label='Generate password'>
                                                <InputGroupButton
                                                    type='button'
                                                    onClick={handleGeneratePassword}
                                                    disabled={setUserPassword.isPending}
                                                    aria-label='Generate password'
                                                >
                                                    <DiceSixIcon
                                                        className='size-4'
                                                        weight='bold'
                                                    />
                                                </InputGroupButton>
                                            </TooltipHint>
                                        }
                                    />
                                    <FieldDescription>
                                        Must be at least 12 characters and contain at
                                        least one uppercase letter, one lowercase
                                        letter, one digit, and one special character.
                                    </FieldDescription>
                                    {fieldState.invalid && (
                                        <FieldError errors={[fieldState.error]} />
                                    )}
                                </Field>
                            )}
                        />
                        <Controller
                            name='confirmNewPassword'
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor={field.name}>
                                        Confirm New Password
                                    </FieldLabel>
                                    <PasswordInput
                                        {...field}
                                        id={field.name}
                                        placeholder='Re-enter new password'
                                        aria-invalid={fieldState.invalid}
                                        disabled={setUserPassword.isPending}
                                        visible={isConfirmPasswordVisible}
                                        onVisibleChange={setIsConfirmPasswordVisible}
                                    />
                                    {fieldState.invalid && (
                                        <FieldError errors={[fieldState.error]} />
                                    )}
                                </Field>
                            )}
                        />
                        {isStepUpRequired && (
                            <PasswordConfirmField
                                label='Your password'
                                value={adminPassword}
                                onChange={setAdminPassword}
                                disabled={setUserPassword.isPending}
                            />
                        )}
                    </FieldGroup>
                    <DialogFooter>
                        <DialogClose
                            render={
                                <Button
                                    type='button'
                                    variant='outline'
                                    size='sm'
                                    disabled={setUserPassword.isPending}
                                />
                            }
                        >
                            Cancel
                        </DialogClose>
                        <Button
                            type='submit'
                            variant='default'
                            size='sm'
                            disabled={
                                setUserPassword.isPending ||
                                (isStepUpRequired && adminPassword.length === 0)
                            }
                        >
                            {setUserPassword.isPending ? 'Changing...' : 'Change'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
