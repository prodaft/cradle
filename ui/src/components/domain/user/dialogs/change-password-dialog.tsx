import { PasswordInput } from '@/components/custom/password-input';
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
import { setFormFieldErrors } from '@/lib/api';
import { zodResolver } from '@hookform/resolvers/zod';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import * as z from 'zod';

const changePasswordSchema = z
    .object({
        oldPassword: z.string().min(1, { error: 'Current password is required' }),
        newPassword: z.string().min(1, { error: 'New password is required' }),
        confirmNewPassword: z
            .string()
            .min(1, { error: 'Please confirm your new password' }),
    })
    .refine((data) => data.newPassword === data.confirmNewPassword, {
        error: 'New passwords do not match',
        path: ['confirmNewPassword'],
    });

type FormData = z.infer<typeof changePasswordSchema>;

/**
 * ChangePasswordDialog component props
 */
interface ChangePasswordDialogProps {
    /** Whether the dialog is open */
    open: boolean;
    /** Callback when dialog open state changes */
    onOpenChange: (open: boolean) => void;
}

/**
 * ChangePasswordDialog component - allows an authenticated user to change their password
 * by providing their old password and a new password in a dialog.
 *
 * @example
 * ```tsx
 * const [open, setOpen] = useState(false);
 * <ChangePasswordDialog open={open} onOpenChange={setOpen} />
 * ```
 */
export default function ChangePasswordDialog({
    open,
    onOpenChange,
}: ChangePasswordDialogProps) {
    const changePassword = useMutation({
        mutationFn: async (data: { oldPassword: string; newPassword: string }) => {
            const { error, response } = await fetchClient.POST('/users/me/password/', {
                body: {
                    old_password: data.oldPassword,
                    new_password: data.newPassword,
                },
            });
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'Password changed successfully',
        },
        onError: (error) =>
            setFormFieldErrors(error, form.setError, ['oldPassword', 'newPassword']),
        onSuccess: () => {
            form.reset();
            onOpenChange(false);
        },
    });

    const form = useForm<FormData>({
        resolver: zodResolver(changePasswordSchema),
        defaultValues: {
            oldPassword: '',
            newPassword: '',
            confirmNewPassword: '',
        },
    });

    const onSubmit = async (data: FormData) => {
        changePassword.mutate({
            oldPassword: data.oldPassword,
            newPassword: data.newPassword,
        });
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className='sm:max-w-md'>
                <form onSubmit={form.handleSubmit(onSubmit)} className='grid gap-4'>
                    <DialogHeader>
                        <DialogTitle>Change Password</DialogTitle>
                        <DialogDescription>
                            Choose a strong password that you haven't used elsewhere.
                        </DialogDescription>
                    </DialogHeader>
                    <FieldGroup className='gap-4'>
                        <Controller
                            name='oldPassword'
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor={field.name}>
                                        Current Password{' '}
                                        <span className='text-destructive'>*</span>
                                    </FieldLabel>
                                    <PasswordInput
                                        {...field}
                                        id={field.name}
                                        placeholder='Enter current password'
                                        aria-invalid={fieldState.invalid}
                                        disabled={changePassword.isPending}
                                        required
                                    />
                                    {fieldState.invalid && (
                                        <FieldError errors={[fieldState.error]} />
                                    )}
                                </Field>
                            )}
                        />

                        <Controller
                            name='newPassword'
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor={field.name}>
                                        New Password{' '}
                                        <span className='text-destructive'>*</span>
                                    </FieldLabel>
                                    <PasswordInput
                                        {...field}
                                        id={field.name}
                                        placeholder='Enter new password'
                                        aria-invalid={fieldState.invalid}
                                        disabled={changePassword.isPending}
                                        required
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
                                        Confirm New Password{' '}
                                        <span className='text-destructive'>*</span>
                                    </FieldLabel>
                                    <PasswordInput
                                        {...field}
                                        id={field.name}
                                        placeholder='Re-enter new password'
                                        aria-invalid={fieldState.invalid}
                                        disabled={changePassword.isPending}
                                        required
                                    />
                                    {fieldState.invalid && (
                                        <FieldError errors={[fieldState.error]} />
                                    )}
                                </Field>
                            )}
                        />
                    </FieldGroup>

                    <DialogFooter>
                        <DialogClose
                            render={
                                <Button
                                    type='button'
                                    variant='outline'
                                    size='sm'
                                    disabled={changePassword.isPending}
                                />
                            }
                        >
                            Cancel
                        </DialogClose>
                        <Button
                            type='submit'
                            variant='default'
                            size='sm'
                            disabled={changePassword.isPending}
                        >
                            {changePassword.isPending ? 'Updating...' : 'Change'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
