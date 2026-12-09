import { AuthHeader, AuthLayout } from '@/components/domain/auth/auth-layout';
import { TwoFactorCodeInput } from '@/components/domain/auth/two-factor-code-input';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { useAuthActions, useAuthState } from '@/hooks/auth/use-auth';
import { getDisplayMessage, parseAPIError } from '@/lib/api';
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

const describeError = async (error: unknown) => {
    try {
        const parsed = await parseAPIError(error);
        return parsed.title && parsed.title !== parsed.detail
            ? `${parsed.title}: ${parsed.detail}`
            : getDisplayMessage(parsed);
    } catch {
        return 'OAuth flow failed. Please try again.';
    }
};

export default function OAuthCallback() {
    const { basePath } = useAuthState();
    const { isLoggedIn, setTokensDirectly } = useAuthActions();
    const router = useRouter();
    const exchangedRef = useRef(false);
    const [apiErrorMessage, setApiErrorMessage] = useState<string | null>(null);
    const [isTwoFactorRequired, setIsTwoFactorRequired] = useState(false);
    const [otp, setOtp] = useState('');
    const [otpError, setOtpError] = useState<string | null>(null);

    const params = useMemo(() => {
        const url = new URL(window.location.href);
        let queryString = url.search;
        if (!queryString && url.hash.includes('?')) {
            queryString = url.hash.slice(url.hash.indexOf('?'));
        }
        const query = new URLSearchParams(queryString);

        if (query.get('error')) return { error: 'OAuth request was denied.' } as const;

        const code = query.get('code');
        if (!code) return { error: 'Missing OAuth authorization code.' } as const;

        const state = query.get('state');
        const pending = readPendingOAuth();
        if (!state || !pending) {
            return {
                error: 'This sign-in was not started in this browser. Please try again.',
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
            if (!basePath) throw new Error('Backend URL is not configured.');
            clearPendingOAuth();

            const body = {
                provider: pending.provider,
                code,
                state,
                redirect_uri: oauthRedirectUri(),
            };

            if (pending.action === 'connect') {
                if (!isLoggedIn()) {
                    throw new Error('You must be logged in to connect accounts.');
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
        onError: async (error) => setApiErrorMessage(await describeError(error)),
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
        if ('error' in params) return;
        exchangedRef.current = true;
        exchange.mutate(params);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const backToSignIn = () => router.navigate({ to: '/login', replace: true });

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
                                <AlertTitle>Error</AlertTitle>
                                <AlertDescription>{otpError}</AlertDescription>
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

    const errorMessage =
        'error' in params
            ? params.error
            : exchange.isError
              ? (apiErrorMessage ?? 'OAuth flow failed. Please try again.')
              : null;
    const statusMessage = errorMessage
        ? 'Unable to continue.'
        : 'Completing sign-in...';

    return (
        <AuthLayout>
            <div className='flex flex-col gap-4'>
                {errorMessage ? (
                    <>
                        <AuthHeader title={statusMessage} description={errorMessage} />
                        <Button className='w-full' onClick={backToSignIn}>
                            Back to sign in
                        </Button>
                    </>
                ) : (
                    <div className='flex items-start gap-3'>
                        <Spinner className='mt-1.5 size-5 text-primary' />
                        <AuthHeader
                            title={statusMessage}
                            description='Please wait while we finalize your sign-in.'
                        />
                    </div>
                )}
            </div>
        </AuthLayout>
    );
}
