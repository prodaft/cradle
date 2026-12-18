import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import HistoryTable from '@/components/domain/history/history-table';
import LoadError from '@/components/feedback/load-error';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { useAuthState } from '@/hooks/auth/use-auth';
import { isLoadFailure } from '@/lib/api';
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
        id: 'history',
        label: 'History',
        icon: ClockCounterClockwiseIcon,
        description: 'View entity history',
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

    const { data, isLoading, error, failureReason, refetch, isFetching } =
        $api.useQuery(
            'get',
            '/entities/{entity_id}/',
            { params: { path: { entity_id: Number(entityId) } } },
            {
                enabled: !!entityId,
                meta: {
                    showErrorToast: false,
                    suppressNotification: true,
                },
            },
        );

    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, data);
    useDockPanelTab({ title: data?.name || '', icon: 'manage-entities' }, !failed);

    const changeTab = (tabId: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...(search as any), tab: tabId },
            replace: true,
        });
    };

    const currentTab = settingsItems.find((item) => item.id === tab);
    const currentDescription = currentTab?.description ?? '';

    if (failed) {
        return (
            <LoadError
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The entity you are looking for does not exist.'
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
            {tab === 'history' ? (
                <HistoryTable contentType='entry' objectId={entityId} />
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
