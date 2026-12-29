import { CopyButton } from '@/components/custom/copy-hint';
import { PasswordInput } from '@/components/custom/password-input';
import PasswordConfirmField from '@/components/domain/user/password-confirm-field';
import ActionErrorAlert from '@/components/feedback/action-error-alert';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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
import { Field, FieldLabel } from '@/components/ui/field';
import { InputGroupButton } from '@/components/ui/input-group';
import { parseAPIError } from '@/lib/api';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';

interface ApiKeyGenerateDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    id: string;
    passwordRequired?: boolean;
}

export default function ApiKeyGenerateDialog({
    open,
    onOpenChange,
    id,
    passwordRequired = false,
}: ApiKeyGenerateDialogProps) {
    const [isRevealed, setIsRevealed] = useState(false);
    const [password, setPassword] = useState('');
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const keyId = useId();

    const {
        mutate,
        reset,
        data: apiKey,
        isPending,
        isIdle,
    } = useMutation({
        mutationFn: async (confirmedPassword?: string) => {
            const { data, error, response } = await fetchClient.POST(
                '/users/{user_id}/api-key/',
                {
                    params: { path: { user_id: id } },
                    body: confirmedPassword ? { password: confirmedPassword } : {},
                },
            );
            if (error) throw { response, error };
            return data.api_key;
        },
        meta: {
            suppressNotification: true,
        },
        onError: async (err) => {
            const parsed = await parseAPIError(err);
            setErrorMessage(parsed.detail);
        },
        onSuccess: () => setErrorMessage(null),
    });

    useEffect(() => {
        if (open) return;
        setIsRevealed(false);
        setPassword('');
        setErrorMessage(null);
        reset();
    }, [open, reset]);

    const isGenerateAllowed = !passwordRequired || password.length > 0;
    const generate = () => mutate(passwordRequired ? password : undefined);

    return (
        <>
            <AlertDialog
                open={open && isIdle}
                onOpenChange={(next) => {
                    if (!next) onOpenChange(false);
                }}
            >
                <AlertDialogContent className='sm:max-w-md'>
                    <AlertDialogHeader>
                        <AlertDialogTitle>API Key</AlertDialogTitle>
                        <AlertDialogDescription>
                            Generating a new API key will invalidate your current key.
                            Any applications using the old key will stop working.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {passwordRequired ? (
                        <PasswordConfirmField
                            value={password}
                            onChange={setPassword}
                            disabled={isPending}
                        />
                    ) : null}
                    <AlertDialogFooter>
                        <AlertDialogCancel variant='outline' size='sm'>
                            Cancel
                        </AlertDialogCancel>
                        <Button
                            type='button'
                            variant='default'
                            size='sm'
                            disabled={!isGenerateAllowed}
                            onClick={generate}
                        >
                            Generate
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <Dialog
                open={open && !isIdle}
                onOpenChange={(next) => {
                    if (!next) onOpenChange(false);
                }}
            >
                <DialogContent className='sm:max-w-md'>
                    <DialogHeader>
                        <DialogTitle>API Key</DialogTitle>
                        {(apiKey || isPending) && (
                            <DialogDescription>
                                {apiKey
                                    ? "API key has been generated. Copy it now as you won't be able to see it again."
                                    : 'Generating your new API key...'}
                            </DialogDescription>
                        )}
                    </DialogHeader>

                    {errorMessage && passwordRequired ? (
                        <PasswordConfirmField
                            value={password}
                            onChange={setPassword}
                            disabled={isPending}
                        />
                    ) : null}

                    {errorMessage ? (
                        <ActionErrorAlert
                            title='Could not generate API key'
                            message={errorMessage}
                        />
                    ) : null}

                    {apiKey ? (
                        <Field>
                            <FieldLabel htmlFor={keyId}>Your new API key</FieldLabel>
                            <PasswordInput
                                id={keyId}
                                name='api-key-value'
                                autoComplete='off'
                                value={apiKey}
                                readOnly
                                className='font-mono'
                                subject='API key'
                                visible={isRevealed}
                                onVisibleChange={setIsRevealed}
                                actions={
                                    <CopyButton
                                        text={apiKey}
                                        label='Copy API key'
                                        render={<InputGroupButton />}
                                    />
                                }
                            />
                        </Field>
                    ) : null}

                    {(errorMessage || apiKey) && (
                        <DialogFooter>
                            {errorMessage ? (
                                <>
                                    <Button
                                        type='button'
                                        variant='outline'
                                        size='sm'
                                        onClick={() => onOpenChange(false)}
                                    >
                                        Close
                                    </Button>
                                    <Button
                                        type='button'
                                        variant='default'
                                        size='sm'
                                        onClick={generate}
                                        disabled={isPending || !isGenerateAllowed}
                                    >
                                        {isPending ? 'Generating...' : 'Retry'}
                                    </Button>
                                </>
                            ) : (
                                <DialogClose
                                    render={
                                        <Button
                                            type='button'
                                            variant='outline'
                                            size='sm'
                                        />
                                    }
                                >
                                    Close
                                </DialogClose>
                            )}
                        </DialogFooter>
                    )}
                </DialogContent>
            </Dialog>
        </>
    );
}
