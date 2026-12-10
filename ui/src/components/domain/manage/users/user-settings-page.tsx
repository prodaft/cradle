import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import HistoryTable from '@/components/domain/history/history-table';
import ActiveSessions from '@/components/domain/user/active-sessions';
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
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import {
    useParams,
    useRouter,
    useRouterState,
    useSearch,
} from '@tanstack/react-router';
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

    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, data);
    useDockPanelTab({ title: data?.username || '', icon: 'manage-users' }, !failed);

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
            {currentTab?.id === 'history' && data?.username && (
                <HistoryTable username={data.username} />
            )}
            {currentTab?.id === 'sessions' && <ActiveSessions userId={userId} />}
        </SettingsPageLayout>
    );
}
