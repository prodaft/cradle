import {
    SettingsPageLayout,
    SettingsSections,
} from '@/components/base/settings-page-layout/settings-page-layout';
import { Badge } from '@/components/custom/badge';
import { HISTORY_PARAM_PREFIX } from '@/components/domain/history/history-search-schema';
import HistoryTable from '@/components/domain/history/history-table';
import LoadError from '@/components/feedback/load-error';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { useAuthState } from '@/hooks/auth/use-auth';
import { isLoadFailure } from '@/lib/api';
import {
    ClockCounterClockwiseIcon,
    GearIcon,
    ShieldIcon,
    UsersThreeIcon,
    WarningIcon,
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { useParams, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import TeamAccessForm from './team-access-form';
import TeamDangerZone from './team-danger-zone';
import TeamForm from './team-form';
import TeamMembersForm from './team-members-form';

const TEAM_SETTINGS_ITEMS = [
    {
        id: 'settings',
        label: 'Settings',
        icon: GearIcon,
        description: 'Team name and description',
        adminOnly: false,
    },
    {
        id: 'members',
        label: 'Members',
        icon: UsersThreeIcon,
        description: 'Leads and members of this team',
        adminOnly: false,
    },
    {
        id: 'access',
        label: 'Access',
        icon: ShieldIcon,
        description: 'Entities this team can access',
        adminOnly: false,
    },
    {
        id: 'history',
        label: 'History',
        icon: ClockCounterClockwiseIcon,
        description: 'Changes to this team',
        adminOnly: true,
    },
    {
        id: 'danger-zone',
        label: 'Danger zone',
        icon: WarningIcon,
        description: "Actions that can't be undone",
        destructive: true,
        adminOnly: true,
    },
];

export default function TeamSettingsPage() {
    const params = useParams({ strict: false });
    const teamId = (params as any).id as string;
    const search = useSearch({ strict: false }) as { tab?: string };
    const { isAdmin } = useAuthState();

    const items = TEAM_SETTINGS_ITEMS.filter((item) => isAdmin || !item.adminOnly);

    const {
        data: team,
        isLoading,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useQuery(
        'get',
        '/teams/{team_id}/',
        {
            params: { path: { team_id: teamId } },
        },
        {
            enabled: !!teamId,
            meta: { showErrorToast: false, suppressNotification: true },
        },
    );

    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, team);
    useDockPanelTab({ title: team?.name || '', icon: 'manage-teams' }, !failed);

    if (failed) {
        return (
            <LoadError
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The team you are looking for does not exist.'
            />
        );
    }

    if (isLoading) {
        return (
            <div className='flex h-full w-full items-center justify-center'>
                <Spinner className='size-8' />
            </div>
        );
    }

    if (!team?.id) {
        return <NotFound message='The team you are looking for does not exist.' />;
    }

    const teamWithId = { ...team, id: team.id };
    const sectionContent: Record<string, ReactNode> = {
        settings: <TeamForm team={teamWithId} />,
        members: <TeamMembersForm team={teamWithId} />,
        access: <TeamAccessForm team={teamWithId} />,
        history: (
            <HistoryTable
                contentType='team'
                objectId={teamId}
                paramPrefix={HISTORY_PARAM_PREFIX}
            />
        ),
        'danger-zone': <TeamDangerZone teamId={team.id} teamName={team.name} />,
    };

    return (
        <SettingsPageLayout
            title={
                <>
                    {team.name}
                    {team.my_role && (
                        <Badge
                            variant={team.my_role === 'lead' ? 'default' : 'secondary'}
                        >
                            {team.my_role === 'lead' ? 'You lead' : 'Member'}
                        </Badge>
                    )}
                </>
            }
            titleClassName='flex items-center gap-2'
            description={team.description || 'Manage team details, members and access.'}
            sections={items}
            initialSection={search.tab}
        >
            <SettingsSections items={items} content={sectionContent} />
        </SettingsPageLayout>
    );
}
