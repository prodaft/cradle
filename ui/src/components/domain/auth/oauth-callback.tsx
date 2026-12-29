import { AuthHeader, AuthLayout } from '@/components/domain/auth/auth-layout';
import { TwoFactorCodeInput } from '@/components/domain/auth/two-factor-code-input';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { useAuthActions, useAuthState } from '@/hooks/auth/use-auth';
import { parseAPIError, UserFacingError } from '@/lib/api';
import { truncateText } from '@/lib/dashboard';
import {
    clearPendingOAuth,
    oauthRedirectUri,
    readPendingOAuth,
    type PendingOAuth,
} from '@/lib/oauth';
import { WarningCircleIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';

interface OAuthCallbackParams {
    code: string;
    state: string;
    pending: PendingOAuth;
}

type TokenPair = components['schemas']['TokenPairRetrieve'];

type ErrorMessage = { title: string; message: string };

const MISCONFIGURED = (code: string) =>
    `The provider refused the request (${code}). Ask an administrator to check the OAuth settings.`;

// Error codes a provider may send back to the redirect URI (RFC 6749 section 4.1.2.1, and
// OpenID Connect). Unknown codes are not shown, so a crafted link can't choose the text.
const PROVIDER_ERRORS = new Map<string, string>([
    [
        'temporarily_unavailable',
        'The provider is temporarily unavailable. Please try again later.',
    ],
    ['server_error', 'The provider ran into an error. Please try again.'],
    ['login_required', 'Sign in at the provider, then try again.'],
    ['interaction_required', 'The provider needs your input. Please try again.'],
    ['consent_required', 'The provider needs your consent. Please try again.'],
    [
        'account_selection_required',
        'Choose an account at the provider, then try again.',
    ],
    ['invalid_request', MISCONFIGURED('invalid_request')],
    ['unauthorized_client', MISCONFIGURED('unauthorized_client')],
    ['unsupported_response_type', MISCONFIGURED('unsupported_response_type')],
    ['invalid_scope', MISCONFIGURED('invalid_scope')],
]);

function providerError(query: URLSearchParams, pending: PendingOAuth | null): string {
    const code = query.get('error') ?? '';
    const description = query.get('error_description')?.trim();
    const ours = !!pending?.state && query.get('state') === pending.state;
    if (ours && description) {
        return truncateText(description, 300);
    }
    if (code === 'access_denied') {
        return pending?.action === 'connect'
            ? 'Connecting the account was cancelled or denied at the provider.'
            : 'The sign-in was cancelled or denied at the provider.';
    }
    return (
        PROVIDER_ERRORS.get(code) ?? 'The provider returned an error. Please try again.'
    );
}

const describeError = async (error: unknown): Promise<ErrorMessage> => {
    if (error instanceof UserFacingError) {
        return { title: 'Unable to continue.', message: error.message };
    }
    const parsed = await parseAPIError(error);
    return { title: parsed.title, message: parsed.detail };
};

export default function OAuthCallback() {
    const { basePath } = useAuthState();
    const { isLoggedIn, setTokensDirectly } = useAuthActions();
    const router = useRouter();
    const exchangedRef = useRef(false);
    const [apiError, setApiError] = useState<ErrorMessage | null>(null);
    const [isTwoFactorRequired, setIsTwoFactorRequired] = useState(false);
    const [otp, setOtp] = useState('');
    const [otpError, setOtpError] = useState<ErrorMessage | null>(null);

    const params = useMemo(() => {
        const url = new URL(window.location.href);
        let queryString = url.search;
        if (!queryString && url.hash.includes('?')) {
            queryString = url.hash.slice(url.hash.indexOf('?'));
        }
        const query = new URLSearchParams(queryString);
        const pending = readPendingOAuth();

        if (query.get('error')) {
            return { error: providerError(query, pending), pending } as const;
        }

        const code = query.get('code');
        if (!code)
            return { error: 'Missing OAuth authorization code.', pending } as const;

        const state = query.get('state');
        if (!state || !pending) {
            return {
                error: 'This sign-in was not started in this browser. Please try again.',
                pending,
            } as const;
        }

        return { code, state, pending } as const;
    }, []);

    const goTo = (path: string) =>
        router.navigate({
            href: path.startsWith('/') ? path : `/${path}`,
            replace: true,
        });

    const signIn = (data: TokenPair, returnPath: string) => {
        setTokensDirectly({
            accessExpiresAt: new Date(data.access_expires_at),
            refreshExpiresAt: new Date(data.refresh_expires_at),
            role: data.role,
            user_id: data.user_id,
        });
        goTo(returnPath === '/oauth/callback' ? '/' : returnPath);
    };

    const exchange = useMutation({
        mutationFn: async ({ code, state, pending }: OAuthCallbackParams) => {
            if (!basePath) throw new UserFacingError('Backend URL is not configured.');
            clearPendingOAuth();

            const body = {
                provider: pending.provider,
                code,
                state,
                redirect_uri: oauthRedirectUri(),
            };

            if (pending.action === 'connect') {
                if (!isLoggedIn()) {
                    throw new UserFacingError(
                        'You must be signed in to connect accounts.',
                    );
                }
                const { error, response } = await fetchClient.POST('/users/me/oauth/', {
                    body,
                });
                if (error) throw { response, error };
                goTo(pending.returnPath || '/settings');
                return;
            }

            const { error, response, data } = await fetchClient.POST(
                '/auth/oauth/login/',
                { body },
            );
            if (error) {
                if (error.code === 'TWO_FACTOR_REQUIRED') {
                    setIsTwoFactorRequired(true);
                    return;
                }
                throw { response, error };
            }
            signIn(data, pending.returnPath);
        },
        meta: { suppressNotification: true },
        onError: async (error) => setApiError(await describeError(error)),
    });

    const verify = useMutation({
        mutationFn: async (code: string) => {
            const { error, response, data } = await fetchClient.POST(
                '/auth/oauth/login/2fa/',
                { body: { otp: code } },
            );
            if (error) throw { response, error };
            if (params.pending) signIn(data, params.pending.returnPath);
        },
        meta: { suppressNotification: true },
        onError: async (error) => setOtpError(await describeError(error)),
    });

    useEffect(() => {
        if (exchangedRef.current) return;
        if ('error' in params) {
            clearPendingOAuth();
            return;
        }
        exchangedRef.current = true;
        exchange.mutate(params);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const backToSignIn = () => router.navigate({ to: '/login', replace: true });
    const connectReturnPath =
        params.pending?.action === 'connect'
            ? params.pending.returnPath || '/settings'
            : null;

    if (isTwoFactorRequired) {
        return (
            <AuthLayout>
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        setOtpError(null);
                        verify.mutate(otp);
                    }}
                >
                    <FieldGroup className='sm:gap-4.5'>
                        <AuthHeader
                            title='Enter your code'
                            description='Open your authenticator app and type the 6-digit code.'
                        />
                        <TwoFactorCodeInput value={otp} onChange={setOtp} />
                        {otpError && (
                            <Alert variant='destructive'>
                                <WarningCircleIcon weight='bold' />
                                <AlertTitle>{otpError.title}</AlertTitle>
                                <AlertDescription>{otpError.message}</AlertDescription>
                            </Alert>
                        )}
                        <Button
                            type='submit'
                            className='w-full'
                            disabled={verify.isPending || otp.length < 6}
                        >
                            {verify.isPending && <Spinner />}
                            Verify
                        </Button>
                        <div className='flex items-center border-t pt-3.5 text-sm sm:text-[0.8125rem]'>
                            <button
                                type='button'
                                className='ml-auto py-2.5 text-primary hover:underline underline-offset-4'
                                onClick={backToSignIn}
                            >
                                Back to sign in
                            </button>
                        </div>
                    </FieldGroup>
                </form>
            </AuthLayout>
        );
    }

    const errorMessage: ErrorMessage | null = params.error
        ? { title: 'Unable to continue.', message: params.error }
        : exchange.isError
          ? (apiError ?? {
                title: 'Unable to continue.',
                message: 'OAuth flow failed. Please try again.',
            })
          : null;

    return (
        <AuthLayout>
            <div className='flex flex-col gap-4'>
                {errorMessage ? (
                    <>
                        <AuthHeader
                            title={errorMessage.title}
                            description={errorMessage.message}
                        />
                        {connectReturnPath !== null ? (
                            <Button
                                className='w-full'
                                onClick={() => goTo(connectReturnPath)}
                            >
                                Back to your account
                            </Button>
                        ) : (
                            <Button className='w-full' onClick={backToSignIn}>
                                Back to sign in
                            </Button>
                        )}
                    </>
                ) : connectReturnPath !== null ? (
                    <div className='flex items-start gap-3'>
                        <Spinner className='mt-1.5 size-5 text-primary' />
                        <AuthHeader
                            title='Connecting your account...'
                            description='Please wait while we link the provider to your account.'
                        />
                    </div>
                ) : (
                    <div className='flex items-start gap-3'>
                        <Spinner className='mt-1.5 size-5 text-primary' />
                        <AuthHeader
                            title='Completing sign-in...'
                            description='Please wait while we finalize your sign-in.'
                        />
                    </div>
                )}
            </div>
        </AuthLayout>
    );
}
