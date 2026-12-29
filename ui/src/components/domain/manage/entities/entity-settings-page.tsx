import {
    SettingsPageLayout,
    SettingsSections,
} from '@/components/base/settings-page-layout/settings-page-layout';
import { HISTORY_PARAM_PREFIX } from '@/components/domain/history/history-search-schema';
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
    WarningIcon,
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { useParams, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import EntityDangerZone from './entity-danger-zone';
import EntityForm from './entity-form';
import EntityPermissionsForm from './entity-permissions-form';
import EntityTeamsForm from './entity-teams-form';

const ENTITY_SETTINGS_ITEMS = [
    {
        id: 'settings',
        label: 'Settings',
        icon: GearIcon,
        description: 'Manage entity properties and settings',
        access: 'manager',
    },
    {
        id: 'users',
        label: 'Users',
        icon: UserIcon,
        description: 'Direct access per user, and the access they get through teams',
        access: 'everyone',
    },
    {
        id: 'teams',
        label: 'Teams',
        icon: UsersThreeIcon,
        description: 'Teams with access to this entity',
        access: 'everyone',
    },
    {
        id: 'history',
        label: 'History',
        icon: ClockCounterClockwiseIcon,
        description: 'View entity history',
        access: 'manager',
    },
    {
        id: 'danger-zone',
        label: 'Danger zone',
        icon: WarningIcon,
        description: "Actions that can't be undone",
        destructive: true,
        access: 'admin',
    },
] as const;

export default function EntitySettingsPage() {
    const params = useParams({ strict: false });
    const entityId = (params as any).id as string;
    const search = useSearch({ strict: false }) as { tab?: string };
    const { isManager, isAdmin } = useAuthState();
    const allowed = { everyone: true, manager: isManager, admin: isAdmin };
    const settingsItems = ENTITY_SETTINGS_ITEMS.filter((item) => allowed[item.access]);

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

    const sectionContent: Record<string, ReactNode> = {
        settings: <EntityForm id={Number(entityId)} />,
        users: <EntityPermissionsForm entityId={Number(entityId)} />,
        teams: <EntityTeamsForm entityId={Number(entityId)} />,
        history: (
            <HistoryTable
                contentType='entry'
                objectId={entityId}
                paramPrefix={HISTORY_PARAM_PREFIX}
            />
        ),
        'danger-zone': data && (
            <EntityDangerZone
                entityId={Number(entityId)}
                entityName={`${data.subtype}:${data.name}`}
            />
        ),
    };

    return (
        <SettingsPageLayout
            title={data?.name}
            titleClassName='flex items-center gap-2'
            description='Manage entity settings and access.'
            sections={settingsItems}
            initialSection={search.tab}
        >
            <SettingsSections items={settingsItems} content={sectionContent} />
        </SettingsPageLayout>
    );
}
