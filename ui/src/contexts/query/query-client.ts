/**
 * Centralized QueryClient configuration
 * All cross-cutting behavior lives here: toasts, session-expired, invalidation
 */

import {
    getDisplayMessage,
    getSuccessMessage,
    isRetryableError,
    parseAPIError,
} from '@/lib/api';
import { SessionExpiredException } from '@services/openapi/auth-exceptions';
import {
    MutationCache,
    QueryCache,
    QueryClient,
    QueryKey,
} from '@tanstack/react-query';
import { toast } from 'sonner';

type InvalidateTarget = { queryKey: QueryKey };

type AppMeta = {
    // queries
    showErrorToast?: boolean;

    // mutations
    successMessage?: string;
    errorMessage?: string;
    suppressNotification?: boolean;
    invalidateQueries?: InvalidateTarget[];

    // shared
    duration?: number;
};

let sessionExpiredHandler: null | (() => void) = null;
let sessionExpiredHandled = false;

export function setSessionExpiredHandler(fn: () => void) {
    sessionExpiredHandler = fn;
}

export function resetSessionExpiredGate() {
    sessionExpiredHandled = false;
}

function triggerSessionExpiredOnce() {
    if (sessionExpiredHandled) return;
    sessionExpiredHandled = true;

    sessionExpiredHandler?.();
}

function isAbortError(err: unknown) {
    return err instanceof DOMException && err.name === 'AbortError';
}

function isAuthError(err: unknown): boolean {
    if (err instanceof SessionExpiredException) return true;
    if (err && typeof err === 'object') {
        const o = err as Record<string, unknown>;
        return (
            o.code === 'UNAUTHENTICATED' ||
            o.code === 'SESSION_RENEWAL_FAILED' ||
            o.code === 'SESSION_EXPIRED' ||
            o.status === 401
        );
    }
    return false;
}

async function handleErrorCommon(error: unknown) {
    if (error instanceof SessionExpiredException) {
        triggerSessionExpiredOnce();
        return { kind: 'sessionExpired' as const };
    }

    const parsed = await parseAPIError(error);
    if (
        parsed.code === 'UNAUTHENTICATED' ||
        parsed.code === 'SESSION_RENEWAL_FAILED' ||
        parsed.code === 'SESSION_EXPIRED'
    ) {
        triggerSessionExpiredOnce();
        return { kind: 'sessionExpired' as const };
    }
    return { kind: 'parsed' as const, parsed, ignore: false };
}

export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 30 * 1000,
            gcTime: 5 * 60 * 1000,
            retry: (failureCount, error) =>
                !isAuthError(error) && isRetryableError(error) && failureCount < 3,
            retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
            refetchOnWindowFocus: true,
            refetchOnReconnect: true,
            refetchOnMount: true,
            throwOnError: false,
        },
        mutations: {
            retry: 0,
            throwOnError: false,
        },
    },

    queryCache: new QueryCache({
        onError: (error, query) => {
            if (isAbortError(error)) return;

            const meta = (query.meta ?? {}) as AppMeta;

            void (async () => {
                try {
                    const res = await handleErrorCommon(error);
                    if (res.kind === 'sessionExpired') return;
                    if (res.ignore) return;

                    // Queries: opt-in toast (prevents refetch spam)
                    if (meta.showErrorToast) {
                        toast.error(
                            meta.errorMessage ?? getDisplayMessage(res.parsed),
                            {
                                duration: meta.duration ?? 5000,
                            },
                        );
                    }
                } catch {
                    toast.error('An error occurred');
                }
            })();
        },
    }),

    mutationCache: new MutationCache({
        onSuccess: (data, _variables, _ctx, mutation) => {
            const meta = (mutation.meta ?? {}) as AppMeta;
            const message = getSuccessMessage(data) ?? meta.successMessage;

            if (!meta.suppressNotification && message) {
                toast.success(message, { duration: meta.duration ?? 3500 });
            }

            meta.invalidateQueries?.forEach((t) => {
                queryClient.invalidateQueries({ queryKey: t.queryKey });
            });
        },

        onError: (error, _variables, _ctx, mutation) => {
            if (isAbortError(error)) return;

            const meta = (mutation.meta ?? {}) as AppMeta;

            void (async () => {
                try {
                    const res = await handleErrorCommon(error);
                    if (res.kind === 'sessionExpired') return;
                    if (res.ignore) return;

                    if (!meta.suppressNotification) {
                        toast.error(
                            meta.errorMessage ?? getDisplayMessage(res.parsed),
                            {
                                duration: meta.duration ?? 5000,
                            },
                        );
                    }
                } catch {
                    if (!meta.suppressNotification) {
                        toast.error('An error occurred');
                    }
                }
            })();
        },
    }),
});
