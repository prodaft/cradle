import { PasswordInput } from '@/components/custom/password-input';
import { AuthHeader, AuthLayout } from '@/components/domain/auth/auth-layout';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldError,
    FieldGroup,
    FieldLabel,
    FieldSeparator,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useAuthActions, useAuthState } from '@/hooks/auth/use-auth';
import { getSuccessMessage, parseAPIError, setFormFieldErrors } from '@/lib/api';
import { startOAuth } from '@/lib/oauth';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircleIcon, InfoIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import * as z from 'zod';

type FormData = z.infer<typeof signupSchema>;

const signupSchema = z
    .object({
        username: z.string().min(1, { error: 'Username is required' }),
        email: z
            .email({ error: 'Invalid email' })
            .min(1, { error: 'Email is required' }),
        password: z
            .string()
            .min(12, { error: 'Password must be at least 12 characters' })
            .regex(/[0-9]/, { error: 'Password must contain at least 1 digit' })
            .regex(/[A-Z]/, {
                error: 'Password must contain at least 1 uppercase letter',
            })
            .regex(/[^a-zA-Z0-9]/, {
                error: 'Password must contain at least 1 special character',
            }),
        passwordCheck: z.string().min(1, { error: 'Please confirm your password' }),
    })
    .refine((data) => data.password === data.passwordCheck, {
        error: 'Passwords do not match',
        path: ['passwordCheck'],
    });

/**
 * Signup component - renders the signup form.
 * Creates new user in the system.
 * On success, redirects to login. On error, displays an error message.
 */
export default function Signup() {
    const [alert, setAlert] = useState<{
        show: boolean;
        message: string;
        color: string;
        title?: string;
    }>({
        show: false,
        message: '',
        color: 'red',
    });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const { basePath } = useAuthState();
    const { isLoggedIn } = useAuthActions();
    const isAlreadyLoggedIn = isLoggedIn();

    const createAccount = useMutation({
        mutationFn: async (data: {
            username: string;
            email: string;
            password: string;
        }) => {
            const {
                error,
                response,
                data: user,
            } = await fetchClient.POST('/auth/signup/', {
                body: {
                    username: data.username,
                    email: data.email,
                    password: data.password,
                },
            });
            if (error) throw { response, error };
            return user;
        },
        meta: {
            suppressNotification: true, // We use Alert for form feedback
        },
        onError: async (error) => {
            if (
                setFormFieldErrors(error, form.setError, [
                    'username',
                    'email',
                    'password',
                ])
            ) {
                setAlert((prev) => ({ ...prev, show: false }));
                return;
            }
            const parsed = await parseAPIError(error);
            setAlert({
                show: true,
                message: parsed.detail,
                color: 'red',
                title: parsed.title,
            });
        },
        onSuccess: (user) => {
            const msg = getSuccessMessage(user);
            setAlert({
                show: true,
                message: msg ?? '',
                color: 'green',
            });
            setTimeout(
                () =>
                    router.navigate({
                        to: '/login',
                        state: location.state,
                        replace: true,
                    }),
                2000,
            );
        },
    });
    const form = useForm<FormData>({
        resolver: zodResolver(signupSchema),
        defaultValues: {
            username: '',
            email: '',
            password: '',
            passwordCheck: '',
        },
    });
    const { isSubmitting } = form.formState;

    const { data: authConfig } = $api.useQuery('get', '/auth/config/', undefined, {
        enabled: !!basePath && !isAlreadyLoggedIn,
        meta: {
            suppressNotification: true,
        },
        select: (config) => ({
            oauthMethods: config.oauth_methods,
            signup: config.signup,
        }),
    });

    const oauthMethods = authConfig?.oauthMethods || [];
    const isRegistrationClosed = authConfig?.signup === false;

    useEffect(() => {
        if (isAlreadyLoggedIn) {
            router.navigate({ to: '/', replace: true });
        }
    }, [isAlreadyLoggedIn, router]);

    const continueWith = async (provider: string, returnPath: string) => {
        try {
            await startOAuth('login', provider, returnPath);
        } catch (error) {
            const parsed = await parseAPIError(error);
            setAlert({
                show: true,
                message: parsed.detail,
                color: 'red',
                title: parsed.title,
            });
        }
    };

    const onSubmit = async (values: FormData) => {
        if (isRegistrationClosed) {
            setAlert({
                show: true,
                message: 'Registration is disabled. Contact an administrator.',
                color: 'red',
            });
            return;
        }

        await createAccount.mutateAsync({
            username: values.username,
            email: values.email,
            password: values.password,
        });
    };

    if (isAlreadyLoggedIn) {
        return null;
    }

    return (
        <AuthLayout>
            <form onSubmit={form.handleSubmit(onSubmit)}>
                <FieldGroup className='gap-[18px] sm:gap-4'>
                    <AuthHeader
                        title='Create an account'
                        description='Enter your details to create an account.'
                    />
                    {isRegistrationClosed && (
                        <Alert role='note'>
                            <InfoIcon weight='bold' />
                            <AlertTitle>Registration is disabled</AlertTitle>
                            <AlertDescription>
                                Use single sign-on or contact an administrator.
                            </AlertDescription>
                        </Alert>
                    )}
                    <Controller
                        name='username'
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldContent>
                                    <FieldLabel htmlFor={field.name}>
                                        Username
                                    </FieldLabel>
                                    <Input
                                        {...field}
                                        id={field.name}
                                        type='text'
                                        aria-invalid={fieldState.invalid}
                                        autoComplete='username'
                                        required
                                        disabled={isRegistrationClosed}
                                    />
                                    {fieldState.invalid && (
                                        <FieldError errors={[fieldState.error]} />
                                    )}
                                </FieldContent>
                            </Field>
                        )}
                    />
                    <Controller
                        name='email'
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldContent>
                                    <FieldLabel htmlFor={field.name}>Email</FieldLabel>
                                    <Input
                                        {...field}
                                        id={field.name}
                                        type='email'
                                        aria-invalid={fieldState.invalid}
                                        autoComplete='email'
                                        required
                                        disabled={isRegistrationClosed}
                                    />
                                    {fieldState.invalid && (
                                        <FieldError errors={[fieldState.error]} />
                                    )}
                                </FieldContent>
                            </Field>
                        )}
                    />
                    <Controller
                        name='password'
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldContent>
                                    <FieldLabel htmlFor={field.name}>
                                        Password
                                    </FieldLabel>
                                    <PasswordInput
                                        {...field}
                                        id={field.name}
                                        aria-invalid={fieldState.invalid}
                                        autoComplete='new-password'
                                        required
                                        disabled={isRegistrationClosed}
                                    />
                                    {fieldState.invalid && (
                                        <FieldError errors={[fieldState.error]} />
                                    )}
                                </FieldContent>
                            </Field>
                        )}
                    />
                    <Controller
                        name='passwordCheck'
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldContent>
                                    <FieldLabel htmlFor={field.name}>
                                        Confirm Password
                                    </FieldLabel>
                                    <PasswordInput
                                        {...field}
                                        id={field.name}
                                        aria-invalid={fieldState.invalid}
                                        autoComplete='new-password'
                                        required
                                        disabled={isRegistrationClosed}
                                    />
                                    {fieldState.invalid && (
                                        <FieldError errors={[fieldState.error]} />
                                    )}
                                </FieldContent>
                            </Field>
                        )}
                    />
                    {alert.show && (
                        <Alert
                            variant={
                                alert.color === 'red' || alert.color === 'error'
                                    ? 'destructive'
                                    : 'default'
                            }
                        >
                            {alert.color === 'green' ? (
                                <CheckCircleIcon weight='bold' />
                            ) : (
                                <WarningCircleIcon weight='bold' />
                            )}
                            <AlertTitle>
                                {alert.color === 'red' || alert.color === 'error'
                                    ? alert.title || 'Error'
                                    : 'Success'}
                            </AlertTitle>
                            <AlertDescription className='whitespace-pre-line'>
                                {alert.message}
                            </AlertDescription>
                        </Alert>
                    )}
                    <Field>
                        <Button
                            type='submit'
                            variant='default'
                            size='default'
                            className='w-full'
                            disabled={isSubmitting || isRegistrationClosed}
                            data-testid='login-register-button'
                        >
                            {!isRegistrationClosed && isSubmitting && <Spinner />}
                            {isRegistrationClosed
                                ? 'Registration disabled'
                                : 'Create account'}
                        </Button>
                    </Field>
                    {oauthMethods.length > 0 && (
                        <>
                            <FieldSeparator>or</FieldSeparator>
                            {oauthMethods.map(({ id, label }) => (
                                <Field key={id}>
                                    <Button
                                        type='button'
                                        variant='outline'
                                        size='default'
                                        className='w-full'
                                        onClick={() => {
                                            let redirectPath = '/';
                                            if (
                                                typeof location.state === 'object' &&
                                                location.state !== null &&
                                                'from' in location.state
                                            ) {
                                                const from = location.state.from;
                                                if (typeof from === 'string') {
                                                    redirectPath = from.includes('#')
                                                        ? from.slice(
                                                              from.indexOf('#') + 1,
                                                          ) || '/'
                                                        : from;
                                                } else if (
                                                    from &&
                                                    typeof from === 'object' &&
                                                    'pathname' in from
                                                ) {
                                                    redirectPath =
                                                        (
                                                            from as {
                                                                pathname?: string;
                                                            }
                                                        ).pathname || '/';
                                                }
                                            }
                                            continueWith(id, redirectPath);
                                        }}
                                    >
                                        Continue with {label}
                                    </Button>
                                </Field>
                            ))}
                        </>
                    )}
                    <Field>
                        <FieldDescription className='border-t pt-3.5 text-center'>
                            Already have an account?{' '}
                            <Link
                                to='/login'
                                className='text-primary underline-offset-4 hover:underline'
                                state={location.state}
                                replace={true}
                            >
                                Sign in
                            </Link>
                        </FieldDescription>
                    </Field>
                </FieldGroup>
            </form>
        </AuthLayout>
    );
}
