import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import ActivityList from '@/components/domain/activity/activity-list';
import ActiveSessions from '@/components/domain/user/active-sessions';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { useAuthState } from '@/hooks/auth/use-auth';
import {
    ClockCounterClockwiseIcon,
    LockKeyIcon,
    PasswordIcon,
    UserIcon,
    UsersThreeIcon,
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import {
    useParams,
    useRouter,
    useRouterState,
    useSearch,
} from '@tanstack/react-router';
import { useMemo } from 'react';
import UserAccountForm from './user-account-form';
import UserManagementActions from './user-management-actions';
import UserPermissionsForm from './user-permissions-form';
import UserTeamsForm from './user-teams-form';

const USER_SETTINGS_ITEMS = [
    {
        id: 'account',
        label: 'Account',
        icon: UserIcon,
        description: 'Manage user account information, access and limits',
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
        id: 'activity',
        label: 'Activity',
        icon: ClockCounterClockwiseIcon,
        description: 'View user activity and audit logs',
    },
    {
        id: 'sessions',
        label: 'Sessions',
        icon: PasswordIcon,
        description: 'View and manage active user sessions',
    },
];

const defaultUserSettingsTabId = USER_SETTINGS_ITEMS[0]?.id ?? 'account';

export default function UserSettingsPage() {
    const params = useParams({ strict: false });
    const userId = (params as any).id as string;
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ strict: false });
    const tab = (search as any)?.tab ?? defaultUserSettingsTabId;
    const { userId: currentUserId } = useAuthState();

    const { data, isLoading, isError } = $api.useQuery(
        'get',
        '/users/{user_id}/',
        { params: { path: { user_id: userId } } },
        {
            enabled: !!userId,
            retry: false,
            meta: {
                showErrorToast: false,
                suppressNotification: true,
            },
        },
    );

    const isOtherAdmin = data?.role === 'admin' && data?.id !== currentUserId;

    const dockPanelTitle = useMemo(
        () =>
            isError
                ? 'Not found'
                : data?.username
                  ? `Manage: ${data.username}`
                  : 'Manage',
        [isError, data?.username],
    );
    useDockPanelTab({
        title: dockPanelTitle,
        icon: isError ? 'not-found' : 'manage-users',
    });

    const handleTabChange = (tabId: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...(search as any), tab: tabId },
            replace: true,
        });
    };

    const currentTab =
        USER_SETTINGS_ITEMS.find((item) => item.id === tab) ??
        USER_SETTINGS_ITEMS.find((item) => item.id === defaultUserSettingsTabId);
    const currentDescription = currentTab?.description ?? '';

    if (isLoading) {
        return (
            <div className='w-full h-full'>
                <div className='flex h-full items-center justify-center'>
                    <Spinner className='size-8' />
                </div>
            </div>
        );
    }

    if (isError) {
        return <NotFound message='The user you are looking for does not exist.' />;
    }

    return (
        <SettingsPageLayout
            title={data?.username}
            description='Manage user account and administrative settings.'
            tabs={USER_SETTINGS_ITEMS}
            tab={currentTab?.id}
            onTabChange={handleTabChange}
            section={{
                title: currentTab?.label || 'Settings',
                description: currentDescription,
            }}
        >
            {currentTab?.id === 'account' && (
                <>
                    <UserAccountForm userId={userId} isOtherAdmin={isOtherAdmin} />
                    {!isOtherAdmin && (
                        <>
                            <div className='flex-none mt-8 mb-4'>
                                <h3 className='text-lg font-medium'>Actions</h3>
                                <p className='text-sm text-muted-foreground'>
                                    One-time actions for this user, applied immediately
                                </p>
                            </div>
                            <Separator className='mb-4 flex-none' />
                            <UserManagementActions userId={userId} />
                        </>
                    )}
                </>
            )}
            {currentTab?.id === 'permissions' && (
                <UserPermissionsForm id={userId} readOnly={isOtherAdmin} />
            )}
            {currentTab?.id === 'teams' && (
                <UserTeamsForm userId={userId} readOnly={data?.role === 'admin'} />
            )}
            {currentTab?.id === 'activity' && data?.username && (
                <ActivityList username={data.username} />
            )}
            {currentTab?.id === 'sessions' && <ActiveSessions userId={userId} />}
        </SettingsPageLayout>
    );
}
