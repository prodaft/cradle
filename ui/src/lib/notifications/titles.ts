import {
    BellSimpleIcon,
    CheckCircleIcon,
    DatabaseIcon,
    FileTextIcon,
    ShareNetworkIcon,
    ShieldCheckIcon,
    SparkleIcon,
    UserPlusIcon,
    UsersThreeIcon,
    WarningCircleIcon,
    type IconWeight,
} from '@phosphor-icons/react';
import type { components } from '@services/openapi/schema';
import { createElement, type ComponentType, type ReactNode } from 'react';

type NotificationIcon = ComponentType<{
    size?: number | string;
    weight?: IconWeight;
    className?: string;
}>;

type NotificationDisplay = {
    title: string;
    icon: NotificationIcon;
    destructive?: boolean;
};

const NOTIFICATIONS: Record<string, NotificationDisplay> = {
    access_request_notification: { title: 'Access request', icon: ShieldCheckIcon },
    access_granted_notification: { title: 'Access granted', icon: CheckCircleIcon },
    new_user_notification: { title: 'New user', icon: UserPlusIcon },
    team_membership_notification: { title: 'Team membership', icon: UsersThreeIcon },
    note_shared_notification: { title: 'Note shared', icon: ShareNetworkIcon },
    report_render_notification: { title: 'Report ready', icon: FileTextIcon },
    report_processing_error_notification: {
        title: 'Report failed',
        icon: WarningCircleIcon,
        destructive: true,
    },
    enrichment_complete_notification: {
        title: 'Enrichment complete',
        icon: SparkleIcon,
    },
    enrichment_error_notification: {
        title: 'Enrichment failed',
        icon: WarningCircleIcon,
        destructive: true,
    },
    digest_complete_notification: { title: 'Digest complete', icon: DatabaseIcon },
    digest_error_notification: {
        title: 'Digest failed',
        icon: WarningCircleIcon,
        destructive: true,
    },
    message_notification: { title: 'Message', icon: BellSimpleIcon },
} satisfies Record<components['schemas']['Notification']['type'], NotificationDisplay>;

/** Title shown on a notification card, toast, and system notification. */
export function notificationTitle(type: string | undefined): string {
    if (!type) return 'Notification';
    return NOTIFICATIONS[type]?.title ?? 'Notification';
}

/** Icon shown on a notification card and on the in-app toast. */
export function notificationIcon(type: string | undefined): NotificationIcon {
    if (!type) return BellSimpleIcon;
    return NOTIFICATIONS[type]?.icon ?? BellSimpleIcon;
}

/** Filled icon for a Sonner toast. */
export function notificationToastIcon(type: string | undefined): ReactNode {
    return createElement(notificationIcon(type), { size: 16, weight: 'fill' });
}

export function notificationDestructive(type: string | undefined): boolean {
    if (!type) return false;
    return NOTIFICATIONS[type]?.destructive ?? false;
}
