import {
    SettingsPageLayout,
    SettingsSections,
} from '@/components/base/settings-page-layout/settings-page-layout';
import { HISTORY_PARAM_PREFIX } from '@/components/domain/history/history-search-schema';
import HistoryTable from '@/components/domain/history/history-table';
import ActiveSessions from '@/components/domain/user/active-sessions';
import { SESSIONS_PARAM_PREFIX } from '@/components/domain/user/active-sessions-search-schema';
import LoadError from '@/components/feedback/load-error';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { useAuthState } from '@/hooks/auth/use-auth';
import { isLoadFailure } from '@/lib/api';
import {
    ClockCounterClockwiseIcon,
    LockKeyIcon,
    PasswordIcon,
    UserIcon,
    UsersThreeIcon,
    WarningIcon,
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { useParams, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import UserAccountForm from './user-account-form';
import UserDangerZone from './user-danger-zone';
import UserManagementActions from './user-management-actions';
import UserPermissionsForm from './user-permissions-form';
import UserTeamsForm from './user-teams-form';

const USER_SETTINGS_ITEMS = [
    {
        id: 'account',
        label: 'Account',
        icon: UserIcon,
        description: 'Manage user account information, role and status',
    },
    {
        id: 'permissions',
        label: 'Permissions',
        icon: LockKeyIcon,
        description: 'Manage entity access permissions for this user',
    },
    {
        id: 'teams',
        label: 'Teams',
        icon: UsersThreeIcon,
        description: 'Manage the teams this user belongs to and their role in each',
    },
    {
        id: 'history',
        label: 'History',
        icon: ClockCounterClockwiseIcon,
        description: 'View user history',
    },
    {
        id: 'sessions',
        label: 'Sessions',
        icon: PasswordIcon,
        description: 'View and manage active user sessions',
    },
    {
        id: 'danger-zone',
        label: 'Danger zone',
        icon: WarningIcon,
        description: "Actions that can't be undone",
        destructive: true,
    },
];

export default function UserSettingsPage() {
    const params = useParams({ strict: false });
    const userId = (params as any).id as string;
    const search = useSearch({ strict: false }) as { tab?: string };
    const { userId: currentUserId } = useAuthState();

    const { data, isLoading, error, failureReason, refetch, isFetching } =
        $api.useQuery(
            'get',
            '/users/{user_id}/',
            { params: { path: { user_id: userId } } },
            {
                enabled: !!userId,
                meta: {
                    showErrorToast: false,
                    suppressNotification: true,
                },
            },
        );

    const isOtherAdmin = data?.role === 'admin' && data?.id !== currentUserId;
    const items = USER_SETTINGS_ITEMS.filter(
        (item) => item.id !== 'danger-zone' || !isOtherAdmin,
    );

    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, data);
    useDockPanelTab({ title: data?.username || '', icon: 'manage-users' }, !failed);

    if (failed) {
        return (
            <LoadError
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The user you are looking for does not exist.'
            />
        );
    }

    if (isLoading) {
        return (
            <div className='w-full h-full'>
                <div className='flex h-full items-center justify-center'>
                    <Spinner className='size-8' />
                </div>
            </div>
        );
    }

    const sectionContent: Record<string, ReactNode> = {
        account: (
            <>
                <UserAccountForm userId={userId} isOtherAdmin={isOtherAdmin} />
                {!isOtherAdmin && (
                    <>
                        <div className='mt-8 mb-4 space-y-4'>
                            <div>
                                <h4 className='font-semibold text-base'>Actions</h4>
                                <p className='text-sm text-muted-foreground'>
                                    One-time actions for this user, applied immediately
                                </p>
                            </div>
                            <Separator />
                        </div>
                        <UserManagementActions userId={userId} />
                    </>
                )}
            </>
        ),
        permissions: <UserPermissionsForm id={userId} readOnly={isOtherAdmin} />,
        teams: <UserTeamsForm userId={userId} readOnly={data?.role === 'admin'} />,
        history: data?.username && (
            <HistoryTable username={data.username} paramPrefix={HISTORY_PARAM_PREFIX} />
        ),
        sessions: (
            <ActiveSessions userId={userId} paramPrefix={SESSIONS_PARAM_PREFIX} />
        ),
        'danger-zone': <UserDangerZone userId={userId} username={data?.username} />,
    };

    return (
        <SettingsPageLayout
            title={data?.username}
            description='Manage user account and administrative settings.'
            sections={items}
            initialSection={search.tab}
        >
            <SettingsSections items={items} content={sectionContent} />
        </SettingsPageLayout>
    );
}
