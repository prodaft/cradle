import SectionLoadError from '@/components/feedback/section-load-error';
import { Button } from '@/components/ui/button';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldLabel,
} from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { isLoadFailure, parseAPIError } from '@/lib/api';
import { startOAuth, type OAuthMethod } from '@/lib/oauth';
import { $api } from '@services/openapi/client';
import { useRouterState } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

interface AccountOAuthListProps {
    target?: string;
}

export default function AccountOAuthList({ target = 'me' }: AccountOAuthListProps) {
    const basePath = import.meta.env.VITE_API_BASE_URL ?? '';
    const location = useRouterState({ select: (state) => state.location });

    const [oauthConnections, setOauthConnections] = useState<Record<string, boolean>>(
        {},
    );
    const [oauthMethods, setOauthMethods] = useState<OAuthMethod[]>([]);
    const [busyProvider, setBusyProvider] = useState<string | null>(null);

    const userQuery = $api.useQuery(
        'get',
        '/users/{user_id}/',
        {
            params: {
                path: {
                    user_id: target,
                },
            },
        },
        { enabled: !!target },
    );
    const userData = userQuery.data;

    const configQuery = $api.useQuery('get', '/auth/config/', undefined, {
        enabled: !!basePath,
        select: (config) => ({
            oauthMethods: config.oauth_methods,
        }),
    });
    const authConfig = configQuery.data;

    useEffect(() => {
        if (userData) {
            const serverConnections = (userData.oauth_connections ?? {}) as Record<
                string,
                boolean
            >;
            setOauthConnections(serverConnections);
        }
    }, [userData]);

    useEffect(() => {
        setOauthMethods(authConfig?.oauthMethods ?? []);
    }, [authConfig]);

    const connections = useMemo(() => {
        const next = { ...oauthConnections };
        oauthMethods.forEach((method) => {
            if (next[method.id] === undefined) {
                next[method.id] = false;
            }
        });
        return next;
    }, [oauthConnections, oauthMethods]);

    const providerRows = useMemo(
        () =>
            Object.entries(connections).map(([provider, connected]) => {
                const method = oauthMethods.find((m) => m.id === provider);
                return {
                    provider,
                    label: method?.label ?? provider,
                    connected,
                };
            }),
        [connections, oauthMethods],
    );

    const connect = async (provider: string) => {
        setBusyProvider(provider);
        try {
            await startOAuth('connect', provider, location.href);
        } catch (error) {
            toast.error((await parseAPIError(error)).detail);
            setBusyProvider(null);
        }
    };

    const disconnectProvider = $api.useMutation(
        'delete',
        '/users/me/oauth/{provider}/',
        {
            onSuccess: (_, provider) => {
                const providerId = provider.params.path.provider;
                const label =
                    oauthMethods.find((m) => m.id === providerId)?.label ?? providerId;
                setOauthConnections((prev) => ({ ...prev, [providerId]: false }));
                toast.success(`${label} disconnected.`);
            },
        },
    );

    const disconnect = (provider: string) => {
        setBusyProvider(provider);
        disconnectProvider.mutate(
            { params: { path: { provider } } },
            { onSettled: () => setBusyProvider(null) },
        );
    };

    const userLoadError = userQuery.error ?? userQuery.failureReason;
    const configLoadError = configQuery.error ?? configQuery.failureReason;
    const loadError = isLoadFailure(userLoadError, userData)
        ? userLoadError
        : isLoadFailure(configLoadError, authConfig)
          ? configLoadError
          : null;
    if (loadError) {
        return (
            <SectionLoadError
                title="Couldn't load the OAuth connections"
                error={loadError}
                onRetry={() => {
                    void userQuery.refetch();
                    void configQuery.refetch();
                }}
                retrying={userQuery.isFetching || configQuery.isFetching}
            />
        );
    }

    if (userQuery.isLoading || configQuery.isLoading) return null;

    if (providerRows.length === 0) {
        return (
            <section id='oauth'>
                <p className='text-sm text-muted-foreground'>
                    No OAuth providers are configured
                </p>
            </section>
        );
    }

    return (
        <section id='oauth'>
            <div className='flex flex-col gap-4'>
                {providerRows.map(({ provider, label, connected }, index) => (
                    <div key={provider}>
                        <Field orientation='horizontal'>
                            <FieldContent>
                                <FieldLabel className='text-sm block mb-0.5'>
                                    {label}
                                </FieldLabel>
                                <FieldDescription>
                                    {connected ? 'Connected' : 'Not connected'}
                                </FieldDescription>
                            </FieldContent>
                            <Button
                                type='button'
                                variant={connected ? 'destructive' : 'outline'}
                                size='sm'
                                className='self-center'
                                onClick={() =>
                                    connected ? disconnect(provider) : connect(provider)
                                }
                                disabled={
                                    busyProvider === provider ||
                                    disconnectProvider.isPending
                                }
                            >
                                {connected ? 'Disconnect' : 'Connect'}
                            </Button>
                        </Field>
                        {index < providerRows.length - 1 && <Separator />}
                    </div>
                ))}
            </div>
        </section>
    );
}
