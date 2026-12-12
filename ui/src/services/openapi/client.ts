import { errorBodyForStatus } from '@/lib/api';
import { SessionExpiredException } from '@services/openapi/auth-exceptions';
import createFetchClient from 'openapi-fetch';
import createClient from 'openapi-react-query';
import type { paths } from './schema';
import { getCsrfToken } from './session-storage';

const baseUrl = import.meta.env.VITE_API_BASE_URL ?? '';

const AUTH_PATHS = [
    '/auth/login/',
    '/auth/oauth/login/',
    '/auth/refresh/',
    '/auth/logout/',
    '/auth/password/reset/',
    '/auth/password/reset/confirm/',
    '/auth/email/confirm/',
    '/auth/signup/',
    '/auth/config/',
] as const satisfies readonly (keyof paths)[];

type EnsureSessionFn = () => Promise<void>;
type RefreshSessionFn = () => Promise<boolean>;

let _ensureSession: EnsureSessionFn | null = null;
let _refreshSession: RefreshSessionFn | null = null;

/**
 * Auth tokens live only in HttpOnly cookies; these callbacks keep the cookie session
 * fresh (refresh before expiry, and once more after a 401).
 */
export function setClientAuthCallbacks(
    ensureSession: EnsureSessionFn | null,
    refreshSession: RefreshSessionFn | null,
) {
    _ensureSession = ensureSession;
    _refreshSession = refreshSession;
}

export async function ensureClientSession(): Promise<boolean> {
    if (!_ensureSession) return false;
    try {
        await _ensureSession();
        return true;
    } catch {
        return false;
    }
}

function isAuthPath(url: string): boolean {
    const path = new URL(url).pathname;
    return AUTH_PATHS.some((p) => path.includes(p));
}

export const fetchClient = createFetchClient<paths>({
    baseUrl,
    credentials: 'include',
});

fetchClient.use({
    onRequest: async ({ request }) => {
        const headers = new Headers(request.headers);

        if (!isAuthPath(request.url) && _ensureSession) {
            try {
                await _ensureSession();
            } catch {
                throw new SessionExpiredException('Unable to renew session');
            }
        }

        const unsafeMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
        if (unsafeMethods.includes(request.method.toUpperCase())) {
            const csrf = getCsrfToken();
            if (csrf) {
                headers.set('X-CSRFToken', csrf);
            }
        }

        return new Request(request, { headers });
    },
});

fetchClient.use({
    onResponse: async ({ response }) => {
        if (
            response.status < 400 ||
            response.headers.get('Content-Type')?.includes('json')
        ) {
            return;
        }
        return new Response(JSON.stringify(errorBodyForStatus(response.status)), {
            status: response.status,
            statusText: response.statusText,
            headers: { 'Content-Type': 'application/json' },
        });
    },
});

fetchClient.use({
    onResponse: async ({ request, response }) => {
        if (response.status !== 401 || isAuthPath(request.url)) {
            return;
        }
        if (!_refreshSession) return;

        const ok = await _refreshSession();
        if (!ok) {
            throw new SessionExpiredException('Session expired');
        }

        const method = request.method.toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
            return;
        }

        const retryResponse = await fetch(request);

        return retryResponse;
    },
});

export const $api = createClient(fetchClient);
