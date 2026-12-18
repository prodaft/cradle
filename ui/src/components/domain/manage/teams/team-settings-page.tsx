import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import { Badge } from '@/components/custom/badge';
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
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';

import {
    useParams,
    useRouter,
    useRouterState,
    useSearch,
} from '@tanstack/react-router';
import TeamAccessForm from './team-access-form';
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
];

export default function TeamSettingsPage() {
    const params = useParams({ strict: false });
    const teamId = (params as any).id as string;
    const router = useRouter();
    const location = useRouterState({ select: (state) => state.location });
    const search = useSearch({ strict: false });
    const { isAdmin } = useAuthState();

    const items = TEAM_SETTINGS_ITEMS.filter((item) => isAdmin || !item.adminOnly);
    const requestedTab = (search as any)?.tab ?? 'settings';
    const currentTab = items.find((item) => item.id === requestedTab) ?? items[0];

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

    const changeTab = (tabId: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...(search as any), tab: tabId },
            replace: true,
        });
    };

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
            description={team.description || currentTab?.description}
            tabs={items}
            tab={currentTab?.id}
            onTabChange={changeTab}
            section={{
                title: currentTab?.label,
                description: currentTab?.description,
            }}
        >
            {currentTab?.id === 'members' ? (
                <TeamMembersForm team={teamWithId} />
            ) : currentTab?.id === 'access' ? (
                <TeamAccessForm team={teamWithId} />
            ) : currentTab?.id === 'history' ? (
                <HistoryTable contentType='team' objectId={teamId} />
            ) : (
                <TeamForm team={teamWithId} />
            )}
        </SettingsPageLayout>
    );
}
