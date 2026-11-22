import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import ActivityList from '@/components/domain/activity/activity-list';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { useAuthState } from '@/hooks/auth/use-auth';
import {
    ClockCounterClockwiseIcon,
    GearIcon,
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
import EntityForm from './entity-form';
import EntityPermissionsForm from './entity-permissions-form';
import EntityTeamsForm from './entity-teams-form';

const ENTITY_SETTINGS_ITEMS = [
    {
        id: 'settings',
        label: 'Settings',
        icon: GearIcon,
        description: 'Manage entity properties and settings',
        managerOnly: true,
    },
    {
        id: 'users',
        label: 'Users',
        icon: UserIcon,
        description: 'Direct access per user, and the access they get through teams',
        managerOnly: false,
    },
    {
        id: 'teams',
        label: 'Teams',
        icon: UsersThreeIcon,
        description: 'Teams with access to this entity',
        managerOnly: false,
    },
    {
        id: 'activity',
        label: 'Activity',
        icon: ClockCounterClockwiseIcon,
        description: 'View entity activity and audit logs',
        managerOnly: true,
    },
];

export default function EntitySettingsPage() {
    const params = useParams({ strict: false });
    const entityId = (params as any).id as string;
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ strict: false });
    const { isManager } = useAuthState();
    const settingsItems = ENTITY_SETTINGS_ITEMS.filter(
        (item) => isManager || !item.managerOnly,
    );
    const defaultTabId = settingsItems[0]?.id ?? 'users';
    const requestedTab = (search as any)?.tab;
    const tab = settingsItems.some((item) => item.id === requestedTab)
        ? requestedTab
        : defaultTabId;

    const { data, isLoading, isError } = $api.useQuery(
        'get',
        '/entities/{entity_id}/',
        { params: { path: { entity_id: Number(entityId) } } },
        {
            enabled: !!entityId,
            retry: false,
            meta: {
                showErrorToast: false,
                suppressNotification: true,
            },
        },
    );

    const dockPanelTitle = useMemo(
        () => (isError ? 'Not found' : data?.name ? `Manage: ${data.name}` : 'Manage'),
        [data?.name, isError],
    );
    useDockPanelTab({
        title: dockPanelTitle,
        icon: isError ? 'not-found' : 'manage-entities',
    });

    const changeTab = (tabId: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...(search as any), tab: tabId },
            replace: true,
        });
    };

    const currentTab = settingsItems.find((item) => item.id === tab);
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
        return <NotFound message='The entity you are looking for does not exist.' />;
    }

    return (
        <SettingsPageLayout
            title={data?.name}
            titleClassName='flex items-center gap-2'
            description={currentDescription || 'Manage entity'}
            tabs={settingsItems}
            tab={tab}
            onTabChange={changeTab}
            section={{
                title: currentTab?.label || 'Settings',
                description: currentDescription,
            }}
        >
            {tab === 'activity' ? (
                <ActivityList contentType='entry' objectId={entityId} />
            ) : tab === 'teams' ? (
                <EntityTeamsForm entityId={Number(entityId)} />
            ) : tab === 'users' ? (
                <EntityPermissionsForm entityId={Number(entityId)} />
            ) : (
                <EntityForm id={Number(entityId)} />
            )}
        </SettingsPageLayout>
    );
}
