import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import ActivityList from '@/components/domain/activity/activity-list';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { queryKeys } from '@/hooks/query';
import { ClockCounterClockwiseIcon, GearIcon } from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useQueryClient } from '@tanstack/react-query';
import {
    useParams,
    useRouter,
    useRouterState,
    useSearch,
} from '@tanstack/react-router';
import { useMemo } from 'react';
import EntryTypeForm from './entry-type-form';

type EntryClass = components['schemas']['EntryClass'];

const ENTRY_TYPE_SETTINGS_ITEMS = [
    {
        id: 'settings',
        label: 'Settings',
        icon: GearIcon,
        description: 'Manage entry type configuration',
    },
    {
        id: 'activity',
        label: 'Activity',
        icon: ClockCounterClockwiseIcon,
        description: 'View entry type activity and logs',
    },
];

const defaultEntryTypeSettingsTabId = ENTRY_TYPE_SETTINGS_ITEMS[0]?.id ?? 'settings';

export default function EntryTypeSettingsPage() {
    const params = useParams({ strict: false });
    const subtype = (params as any).id as string;
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ strict: false });
    const tab = (search as any)?.tab ?? defaultEntryTypeSettingsTabId;
    const queryClient = useQueryClient();

    const {
        data: entryType,
        isLoading,
        isError,
    } = $api.useQuery(
        'get',
        '/entry-classes/{class_subtype}/',
        { params: { path: { class_subtype: subtype } } },
        {
            enabled: !!subtype,
            retry: false,
            meta: {
                showErrorToast: false,
                suppressNotification: true,
            },
        },
    );

    const dockPanelTitle = useMemo(
        () =>
            isError
                ? 'Not found'
                : entryType?.subtype
                  ? `Manage: ${entryType.subtype}`
                  : `Manage: ${subtype}`,
        [entryType?.subtype, isError, subtype],
    );
    useDockPanelTab({
        title: dockPanelTitle,
        icon: isError ? 'not-found' : 'manage-entry-types',
    });

    const changeTab = (tabId: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...(search as any), tab: tabId },
            replace: true,
        });
    };

    const currentTab =
        ENTRY_TYPE_SETTINGS_ITEMS.find((item) => item.id === tab) ??
        ENTRY_TYPE_SETTINGS_ITEMS.find(
            (item) => item.id === defaultEntryTypeSettingsTabId,
        );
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
        return (
            <NotFound message='The entry type you are looking for does not exist.' />
        );
    }

    return (
        <SettingsPageLayout
            title={entryType?.subtype || subtype}
            description={currentDescription || 'Manage entry type'}
            tabs={ENTRY_TYPE_SETTINGS_ITEMS}
            tab={tab}
            onTabChange={changeTab}
            section={{
                title: currentTab?.label || 'Settings',
                description: currentDescription,
            }}
        >
            {tab === 'activity' ? (
                <ActivityList contentType='entryclass' objectId={subtype} />
            ) : (
                <EntryTypeForm
                    id={subtype}
                    onAdd={(newEntryType: EntryClass) => {
                        queryClient.invalidateQueries({
                            queryKey: queryKeys.entryTypes.apiList(),
                        });
                        queryClient.invalidateQueries({
                            queryKey: queryKeys.entryTypes.stream(),
                        });
                        queryClient.invalidateQueries({
                            queryKey: queryKeys.entryTypes.apiDetail(subtype),
                        });
                        if (newEntryType.subtype && newEntryType.subtype !== subtype) {
                            queryClient.invalidateQueries({
                                queryKey: queryKeys.entryTypes.apiDetail(
                                    newEntryType.subtype,
                                ),
                            });
                            router.navigate({
                                to: `/manage/entry-types/${encodeURIComponent(newEntryType.subtype)}` as any,
                            });
                        }
                    }}
                />
            )}
        </SettingsPageLayout>
    );
}
