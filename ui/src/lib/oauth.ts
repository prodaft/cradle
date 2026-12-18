import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';

type OAuthAction = 'login' | 'connect';

export type OAuthMethod = components['schemas']['OAuthMethod'];

/** The flow this browser started, kept until the provider sends it back to /oauth/callback. */
export interface PendingOAuth {
    action: OAuthAction;
    provider: string;
    returnPath: string;
    state?: string;
}

const PENDING_KEY = 'oauth_pending';

export const oauthRedirectUri = () => `${window.location.origin}/oauth/callback`;

/**
 * Send the browser to the provider's sign-in page.
 *
 * The backend makes the URL and keeps its state and PKCE verifier in a cookie, so only a callback from this flow
 * can finish it.
 */
export async function startOAuth(
    action: OAuthAction,
    provider: string,
    returnPath: string,
): Promise<void> {
    const body = { provider, redirect_uri: oauthRedirectUri() };
    const { data, error, response } =
        action === 'connect'
            ? await fetchClient.POST('/users/me/oauth/start/', { body })
            : await fetchClient.POST('/auth/oauth/login/start/', { body });
    if (error) throw { response, error };

    const url = data.authorization_url;
    const state =
        new URL(url, window.location.origin).searchParams.get('state') ?? undefined;
    const pending: PendingOAuth = { action, provider, returnPath, state };
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    const apiRoot = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/api\/?$/, '');
    window.location.assign(
        /^https?:\/\//.test(url) || !apiRoot
            ? url
            : `${apiRoot}${url.startsWith('/') ? '' : '/'}${url}`,
    );
}

/** The flow this browser started; null if there is none. */
export function readPendingOAuth(): PendingOAuth | null {
    try {
        const pending = JSON.parse(
            localStorage.getItem(PENDING_KEY) ?? 'null',
        ) as PendingOAuth | null;
        return pending?.provider &&
            typeof pending.returnPath === 'string' &&
            (pending.action === 'login' || pending.action === 'connect')
            ? pending
            : null;
    } catch {
        return null;
    }
}

export const clearPendingOAuth = () => localStorage.removeItem(PENDING_KEY);
