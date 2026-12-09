import { PasswordInput } from '@/components/custom/password-input';
import { AuthHeader, AuthLayout } from '@/components/domain/auth/auth-layout';
import { TwoFactorCodeInput } from '@/components/domain/auth/two-factor-code-input';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel, FieldSeparator } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useAuthActions, useAuthState } from '@/hooks/auth/use-auth';
import { getDisplayMessage, parseAPIError } from '@/lib/api';
import { startOAuth } from '@/lib/oauth';
import { WarningCircleIcon } from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';

const getRedirectPath = (from: string | { pathname: string } | undefined) =>
    typeof from === 'string'
        ? from.includes('#')
            ? from.slice(from.indexOf('#') + 1) || '/'
            : from
        : from?.pathname || '/';

/**
 * Login component - renders the login form.
 * Sets the username and password states for the AuthProvider when successfully logged in with the server
 * On error, displays an error message.
 */
export default function Login() {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [otp, setOtp] = useState('');
    const [isTwoFactorRequired, setIsTwoFactorRequired] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [formErrorTitle, setFormErrorTitle] = useState<string | undefined>(undefined);
    const location = useRouterState({
        select: (state) => state.location,
    });

    const { from } = (location.state as { from?: string | { pathname: string } }) || {
        from: { pathname: '/' },
    };

    const { basePath } = useAuthState();
    const { logIn, isLoggedIn } = useAuthActions();
    const loggedIn = isLoggedIn();

    const router = useRouter();

    const { data: userConfig } = $api.useQuery('get', '/auth/config/', undefined, {
        enabled: !!basePath && !loggedIn,
        meta: {
            suppressNotification: true,
        },
        select: (config) => ({
            oauthMethods: config.oauth_methods,
            signup: config.signup,
        }),
    });

    const oauthMethods = userConfig?.oauthMethods || [];

    useEffect(() => {
        if (loggedIn) {
            router.navigate({ to: '/', replace: true });
        }
    }, [loggedIn, router]);

    const continueWith = async (provider: string) => {
        setFormError(null);
        setFormErrorTitle(undefined);
        try {
            await startOAuth('login', provider, getRedirectPath(from));
        } catch (error) {
            const parsed = await parseAPIError(error);
            setFormError(getDisplayMessage(parsed));
            setFormErrorTitle(parsed.title);
        }
    };

    const submit = async (e: React.SubmitEvent) => {
        e.preventDefault();

        if (isSubmitting) {
            return;
        }

        setIsSubmitting(true);
        setFormError(null);
        setFormErrorTitle(undefined);

        try {
            const result = await logIn(
                username,
                password,
                isTwoFactorRequired && otp ? otp : null,
            );

            if (result.result === 'success') {
                setIsTwoFactorRequired(false);

                router.navigate({
                    to: getRedirectPath(from) as any,
                    replace: true,
                });
                return;
            } else if (result.result === 'requires_2fa') {
                setIsTwoFactorRequired(true);
            } else {
                setFormError(result.message || 'Login failed');
                setFormErrorTitle(result.title);
            }
        } catch (error) {
            try {
                const parsed = await parseAPIError(error);
                setFormError(getDisplayMessage(parsed));
                setFormErrorTitle(parsed.title);
            } catch {
                setFormError('Login failed');
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    if (loggedIn) {
        return null;
    }

    const errorAlert = formError && (
        <Alert variant='destructive'>
            <WarningCircleIcon weight='bold' />
            <AlertTitle>{formErrorTitle || 'Error'}</AlertTitle>
            <AlertDescription>{formError}</AlertDescription>
        </Alert>
    );

    return (
        <AuthLayout>
            <form onSubmit={submit}>
                {isTwoFactorRequired ? (
                    <FieldGroup className='sm:gap-4.5'>
                        <AuthHeader
                            title='Enter your code'
                            description='Open your authenticator app and type the 6-digit code.'
                        />
                        <TwoFactorCodeInput value={otp} onChange={setOtp} />
                        {errorAlert}
                        <Button
                            type='submit'
                            className='w-full'
                            disabled={isSubmitting || otp.length < 6}
                            data-testid='login-register-button'
                        >
                            {isSubmitting && <Spinner />}
                            Verify
                        </Button>
                        <div className='flex items-center gap-3 border-t pt-3.5 text-sm text-muted-foreground sm:text-[0.8125rem]'>
                            <span className='min-w-0 truncate'>
                                Signing in as {username}
                            </span>
                            <button
                                type='button'
                                className='ml-auto py-2.5 text-primary hover:underline underline-offset-4'
                                data-testid='back-button'
                                onClick={() => {
                                    setIsTwoFactorRequired(false);
                                    setOtp('');
                                    setFormError(null);
                                }}
                            >
                                Back
                            </button>
                        </div>
                    </FieldGroup>
                ) : (
                    <FieldGroup className='gap-4.5 sm:gap-4'>
                        <AuthHeader
                            title='Sign in'
                            description={
                                basePath &&
                                userConfig?.signup !== false && (
                                    <>
                                        Don&apos;t have an account?{' '}
                                        <Link
                                            to='/signup'
                                            className='text-primary underline-offset-4 hover:underline'
                                            replace={true}
                                            state={{ from: from } as any}
                                        >
                                            Sign up
                                        </Link>
                                    </>
                                )
                            }
                        />
                        {errorAlert}
                        <Field>
                            <FieldLabel htmlFor='username'>Username</FieldLabel>
                            <Input
                                id='username'
                                name='username'
                                type='text'
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                autoComplete='username'
                                autoFocus={true}
                                required
                            />
                        </Field>
                        <Field>
                            <div className='flex items-center'>
                                <FieldLabel htmlFor='password'>Password</FieldLabel>
                                <Link
                                    to='/forgot-password'
                                    className='ml-auto text-xs text-primary underline-offset-4 hover:underline'
                                    replace={true}
                                >
                                    Forgot password?
                                </Link>
                            </div>
                            <PasswordInput
                                id='password'
                                name='password'
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                autoComplete='current-password'
                                required
                            />
                        </Field>
                        <Button
                            type='submit'
                            className='w-full'
                            disabled={isSubmitting}
                            data-testid='login-register-button'
                        >
                            {isSubmitting && <Spinner />}
                            Sign in
                        </Button>
                        {oauthMethods.length > 0 && (
                            <>
                                <FieldSeparator>or</FieldSeparator>
                                {oauthMethods.map(({ id, label }) => (
                                    <Button
                                        key={id}
                                        type='button'
                                        variant='outline'
                                        className='w-full'
                                        onClick={() => continueWith(id)}
                                    >
                                        Continue with {label}
                                    </Button>
                                ))}
                            </>
                        )}
                    </FieldGroup>
                )}
            </form>
        </AuthLayout>
    );
}
