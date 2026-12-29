import ApiKeyGenerateDialog from '@/components/domain/user/dialogs/api-key-generate-dialog';
import ChangePasswordDialog from '@/components/domain/user/dialogs/change-password-dialog';
import TwoFactorSetupDialog from '@/components/domain/user/dialogs/two-factor-setup-dialog';
import SectionLoadError from '@/components/feedback/section-load-error';
import { Button } from '@/components/ui/button';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { $api } from '@services/openapi/client';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';

interface AccountSecurityActionsProps {
    target?: string;
}

export default function AccountSecurityActions({
    target = 'me',
}: AccountSecurityActionsProps) {
    const [isTwoFactorEnabled, setIsTwoFactorEnabled] = useState(false);
    const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
    const [isApiKeyOpen, setIsApiKeyOpen] = useState(false);
    const [isTwoFactorOpen, setIsTwoFactorOpen] = useState(false);
    const [isDisableMode, setIsDisableMode] = useState(false);

    const changeId = useId();
    const apiKeyId = useId();
    const twoFactorId = useId();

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

    useEffect(() => {
        if (currentUser) {
            setIsTwoFactorEnabled(currentUser.two_factor_enabled || false);
        }
    }, [currentUser]);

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

    return (
        <>
            <section id='security'>
                <div className='flex flex-col gap-4'>
                    <FieldGroup className='gap-4'>
                        <Field orientation='horizontal'>
                            <FieldContent>
                                <FieldLabel
                                    className='text-sm block mb-0.5'
                                    htmlFor={changeId}
                                >
                                    Password
                                </FieldLabel>
                                <FieldDescription>
                                    Change your account password
                                </FieldDescription>
                            </FieldContent>
                            <Button
                                id={changeId}
                                type='button'
                                variant='outline'
                                size='sm'
                                className='self-center'
                                onClick={() => setIsChangePasswordOpen(true)}
                            >
                                Change
                            </Button>
                        </Field>

                        <Separator />

                        <Field orientation='horizontal'>
                            <FieldContent>
                                <FieldLabel
                                    className='text-sm block mb-0.5'
                                    htmlFor={apiKeyId}
                                >
                                    API Key
                                </FieldLabel>
                                <FieldDescription>
                                    Generate key for API access
                                </FieldDescription>
                            </FieldContent>
                            <Button
                                id={apiKeyId}
                                type='button'
                                variant='outline'
                                size='sm'
                                className='self-center'
                                onClick={() => setIsApiKeyOpen(true)}
                            >
                                Generate
                            </Button>
                        </Field>

                        <Separator />

                        <Field orientation='horizontal'>
                            <FieldContent>
                                <FieldLabel
                                    className='text-sm block mb-0.5'
                                    htmlFor={twoFactorId}
                                >
                                    Two-Factor Auth
                                </FieldLabel>
                                <FieldDescription>
                                    Protect your account with one-time codes from an
                                    authenticator app
                                </FieldDescription>
                            </FieldContent>
                            <Button
                                id={twoFactorId}
                                type='button'
                                variant={isTwoFactorEnabled ? 'destructive' : 'outline'}
                                size='sm'
                                className='self-center'
                                onClick={() => {
                                    setIsDisableMode(isTwoFactorEnabled);
                                    setIsTwoFactorOpen(true);
                                }}
                            >
                                {isTwoFactorEnabled ? 'Disable' : 'Enable'}
                            </Button>
                        </Field>
                    </FieldGroup>
                </div>
            </section>

            <ChangePasswordDialog
                open={isChangePasswordOpen}
                onOpenChange={setIsChangePasswordOpen}
            />
            {currentUser.id && (
                <ApiKeyGenerateDialog
                    open={isApiKeyOpen}
                    onOpenChange={setIsApiKeyOpen}
                    id={currentUser.id}
                    passwordRequired={passwordRequired}
                />
            )}
            <TwoFactorSetupDialog
                open={isTwoFactorOpen}
                onOpenChange={setIsTwoFactorOpen}
                isDisabling={isDisableMode}
                passwordRequired={passwordRequired}
                onSuccess={() => {
                    setIsTwoFactorEnabled((prev) => !prev);
                    toast.success(
                        isDisableMode
                            ? 'Two-Factor Auth has been disabled.'
                            : 'Two-Factor Auth has been enabled.',
                    );
                }}
            />
        </>
    );
}
