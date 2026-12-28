import { DateTime } from '@/components/base/date-time/date-time';
import { TooltipHint } from '@/components/custom/tooltip';
import { ACCESS_OPTIONS } from '@/components/domain/manage/access-options';
import { toastReportUnavailable } from '@/components/domain/reports/report-availability';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { queryKeys } from '@/hooks/query';
import {
    notificationDestructive,
    notificationIcon,
    notificationTitle,
} from '@/lib/notifications/titles';
import { EnvelopeIcon, EnvelopeOpenIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { formatDistanceToNow } from 'date-fns';
import React, { useEffect, useState } from 'react';

type Notification = components['schemas']['Notification'];
type AccessRequestNotification = components['schemas']['AccessRequestNotification'];
type NewUserNotification = components['schemas']['NewUserNotification'];
type NoteSharedNotification = components['schemas']['NoteSharedNotification'];
type ReportRenderNotification = components['schemas']['ReportRenderNotification'];
type EnrichmentCompleteNotification =
    components['schemas']['EnrichmentCompleteNotification'];
type EnrichmentErrorNotification = components['schemas']['EnrichmentErrorNotification'];
type DigestCompleteNotification = components['schemas']['DigestCompleteNotification'];
type DigestErrorNotification = components['schemas']['DigestErrorNotification'];
type AccessType = components['schemas']['AccessTypeEnum'];
type GrantAccessType = components['schemas']['GrantAccessRequest']['access_type'];

interface NotificationCardProps {
    notification: Notification;
}

export default function NotificationCard({
    notification,
}: NotificationCardProps): React.JSX.Element {
    const { id, message, created_at, is_unread } = notification;
    const [unreadStatus, setUnreadStatus] = useState(is_unread);
    const queryClient = useQueryClient();
    const router = useRouter();

    useEffect(() => {
        setUnreadStatus(is_unread);
    }, [id, is_unread]);

    const title = notificationTitle(notification.type);
    const Icon = notificationIcon(notification.type);
    const variant = notificationDestructive(notification.type)
        ? 'destructive'
        : 'default';

    const refreshNotifications = () => {
        for (const queryKey of queryKeys.notifications.all()) {
            void queryClient.invalidateQueries({ queryKey });
        }
    };

    const updateUnreadStatus = useMutation({
        mutationFn: async ({ id, is_unread }: { id: string; is_unread: boolean }) => {
            const { error, response } = await fetchClient.PATCH(
                '/notifications/{notification_id}/',
                {
                    params: { path: { notification_id: id } },
                    body: { is_unread },
                },
            );
            if (error) throw { response, error };
        },
        onSuccess: (_data, variables) => {
            setUnreadStatus(variables.is_unread);
            refreshNotifications();
        },
    });

    const grantRequest = useMutation({
        mutationFn: async ({
            notificationId,
            accessType,
        }: {
            notificationId: string;
            accessType: GrantAccessType;
        }) => {
            const { error, response } = await fetchClient.POST(
                '/notifications/{notification_id}/grant/',
                {
                    params: { path: { notification_id: notificationId } },
                    body: { access_type: accessType },
                },
            );
            if (error) throw { response, error };
        },
        onSettled: refreshNotifications,
        meta: { successMessage: 'Access granted' },
    });

    const denyRequest = useMutation({
        mutationFn: async (notificationId: string) => {
            const { error, response } = await fetchClient.POST(
                '/notifications/{notification_id}/deny/',
                { params: { path: { notification_id: notificationId } } },
            );
            if (error) throw { response, error };
        },
        onSettled: refreshNotifications,
        meta: { successMessage: 'Access request denied' },
    });

    const activateUser = useMutation({
        mutationFn: async (userId: string) => {
            const { error, response } = await fetchClient.PATCH('/users/{user_id}/', {
                params: { path: { user_id: userId } },
                body: { is_active: true },
            });
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'User activated successfully.',
            invalidateQueries: [
                { queryKey: queryKeys.users.apiList() },
                { queryKey: queryKeys.users.apiDetails() },
            ],
        },
    });

    const fetchReportUrl = useMutation({
        mutationFn: async (reportId: string) => {
            const { data, error, response } = await fetchClient.GET(
                '/reports/{report_id}/',
                {
                    params: {
                        path: { report_id: reportId },
                        query: {
                            download_url: false,
                        },
                    },
                },
            );
            if (error) throw { response, error };
            return data!;
        },
        onSuccess: (report) => {
            if (report.report_url) {
                window.open(report.report_url, '_blank');
            } else {
                toastReportUnavailable(report);
            }
        },
    });

    const toggleUnread = () => {
        if (!id) return;
        const next = !unreadStatus;
        updateUnreadStatus.mutate({ id, is_unread: next });
    };

    const accessRequest =
        notification.type === 'access_request_notification'
            ? (notification as AccessRequestNotification)
            : null;
    const accessIndex = ACCESS_OPTIONS.findIndex(
        ({ value }) => value === (accessRequest?.requester_access ?? 'none'),
    );
    const requesterAccess = accessIndex > 0 ? ACCESS_OPTIONS[accessIndex] : undefined;
    const grantOptions = ACCESS_OPTIONS.slice(accessIndex + 1);
    const requested = accessRequest?.requested_access ?? 'read-write';
    const isOpen =
        !!accessRequest &&
        !accessRequest.denied_at &&
        accessIndex < ACCESS_OPTIONS.findIndex(({ value }) => value === requested);

    const answering = grantRequest.isPending || denyRequest.isPending;

    const grantAccess = (access: AccessType) => () => {
        if (!id || access === 'none') return;
        grantRequest.mutate({ notificationId: id, accessType: access });
    };

    const denyAccess = () => {
        if (!id) return;
        denyRequest.mutate(id);
    };

    const activateNewUser = () => {
        const notif = notification as NewUserNotification;
        if (!notif.new_user?.id) return;
        activateUser.mutate(notif.new_user.id);
    };

    const viewReport = () => {
        const notif = notification as ReportRenderNotification;
        if (!notif.report_id) return;
        fetchReportUrl.mutate(notif.report_id);
    };

    const relativeTime = created_at
        ? formatDistanceToNow(new Date(created_at), { addSuffix: true })
        : 'N/A';

    const isActionable = !!(
        notification.type === 'access_request_notification' ||
        notification.type === 'new_user_notification' ||
        notification.type === 'note_shared_notification' ||
        notification.type === 'report_render_notification' ||
        notification.type === 'report_processing_error_notification' ||
        notification.type === 'enrichment_complete_notification' ||
        notification.type === 'enrichment_error_notification' ||
        notification.type === 'digest_complete_notification' ||
        notification.type === 'digest_error_notification'
    );

    return (
        <Alert variant={variant} role='article'>
            <Icon weight='fill' />

            <AlertTitle className='flex items-center gap-2 pr-6'>
                <span className='truncate'>{title}</span>
                <TooltipHint label={<DateTime value={created_at} />}>
                    <span className='shrink-0 text-xs font-normal text-muted-foreground'>
                        {relativeTime}
                    </span>
                </TooltipHint>
            </AlertTitle>

            <div className='absolute top-1.5 right-1.5'>
                <TooltipHint label={unreadStatus ? 'Mark as read' : 'Mark as unread'}>
                    <Button
                        aria-label={unreadStatus ? 'Mark as read' : 'Mark as unread'}
                        variant='ghost'
                        size='icon-xs'
                        onClick={toggleUnread}
                    >
                        {unreadStatus ? (
                            <EnvelopeIcon weight='bold' data-testid='mark-read' />
                        ) : (
                            <EnvelopeOpenIcon weight='bold' data-testid='mark-unread' />
                        )}
                    </Button>
                </TooltipHint>
            </div>

            <AlertDescription>
                <p>{message}</p>

                {isActionable && (
                    <div className='-mt-1 flex flex-wrap gap-2'>
                        {accessRequest && (
                            <>
                                {accessRequest.denied_at && (
                                    <span className='self-center text-muted-foreground'>
                                        Denied
                                        {accessRequest.denied_by &&
                                            ` by ${accessRequest.denied_by.username}`}
                                    </span>
                                )}
                                {isOpen && (
                                    <>
                                        {grantOptions.map(({ value, label }) => (
                                            <Button
                                                key={value}
                                                size='xs'
                                                variant={
                                                    value === requested
                                                        ? 'default'
                                                        : 'secondary'
                                                }
                                                disabled={answering}
                                                onClick={grantAccess(value)}
                                            >
                                                {label}
                                            </Button>
                                        ))}
                                        <Button
                                            size='xs'
                                            variant='destructive'
                                            disabled={answering}
                                            onClick={denyAccess}
                                        >
                                            Deny
                                        </Button>
                                    </>
                                )}
                                {requesterAccess && (
                                    <span className='self-center text-muted-foreground'>
                                        Has {requesterAccess.label} access
                                    </span>
                                )}
                            </>
                        )}

                        {notification.type === 'new_user_notification' && (
                            <Button size='xs' onClick={activateNewUser}>
                                Activate user
                            </Button>
                        )}

                        {notification.type === 'note_shared_notification' && (
                            <Button
                                size='xs'
                                onClick={() => {
                                    const notif =
                                        notification as NoteSharedNotification;
                                    if (!notif.note_id) return;
                                    router.navigate({
                                        to: `/notes/${notif.note_id}` as any,
                                    });
                                }}
                            >
                                Open note
                            </Button>
                        )}

                        {notification.type === 'report_render_notification' && (
                            <Button size='xs' onClick={viewReport}>
                                View report
                            </Button>
                        )}

                        {notification.type ===
                            'report_processing_error_notification' && (
                            <Button
                                size='xs'
                                onClick={() => router.navigate({ to: '/reports' })}
                            >
                                View details
                            </Button>
                        )}

                        {notification.type === 'enrichment_complete_notification' && (
                            <Button
                                size='xs'
                                onClick={() => {
                                    const notif =
                                        notification as EnrichmentCompleteNotification;
                                    if (!notif.enrichment_request_id) return;
                                    router.navigate({
                                        to: '/enrichment/$id',
                                        params: {
                                            id: notif.enrichment_request_id,
                                        },
                                    });
                                }}
                            >
                                View enrichment
                            </Button>
                        )}

                        {notification.type === 'enrichment_error_notification' && (
                            <Button
                                size='xs'
                                onClick={() => {
                                    const notif =
                                        notification as EnrichmentErrorNotification;
                                    if (!notif.enrichment_request_id) return;
                                    router.navigate({
                                        to: '/enrichment/$id',
                                        params: {
                                            id: notif.enrichment_request_id,
                                        },
                                    });
                                }}
                            >
                                View details
                            </Button>
                        )}

                        {(notification.type === 'digest_complete_notification' ||
                            notification.type === 'digest_error_notification') && (
                            <Button
                                size='xs'
                                onClick={() => {
                                    const notif = notification as
                                        | DigestCompleteNotification
                                        | DigestErrorNotification;
                                    if (!notif.digest_id) return;
                                    router.navigate({
                                        to: '/digest-data/$id',
                                        params: { id: notif.digest_id },
                                    });
                                }}
                            >
                                View digest
                            </Button>
                        )}
                    </div>
                )}
            </AlertDescription>
        </Alert>
    );
}
