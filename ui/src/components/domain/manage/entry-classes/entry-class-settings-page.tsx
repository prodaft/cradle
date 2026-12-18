import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import HistoryTable from '@/components/domain/history/history-table';
import LoadError from '@/components/feedback/load-error';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { useAuthState } from '@/hooks/auth/use-auth';
import { queryKeys } from '@/hooks/query';
import { isLoadFailure } from '@/lib/api';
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
import EntryClassForm from './entry-class-form';

type EntryClass = components['schemas']['EntryClass'];

const ENTRY_CLASS_SETTINGS_ITEMS = [
    {
        id: 'settings',
        label: 'Settings',
        icon: GearIcon,
        description: 'Manage entry class configuration',
        adminOnly: false,
    },
    {
        id: 'history',
        label: 'History',
        icon: ClockCounterClockwiseIcon,
        description: 'View entry class history',
        adminOnly: true,
    },
];

const defaultEntryClassSettingsTabId = ENTRY_CLASS_SETTINGS_ITEMS[0]?.id ?? 'settings';

export default function EntryClassSettingsPage() {
    const params = useParams({ strict: false });
    const subtype = (params as any).id as string;
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ strict: false });
    const tab = (search as any)?.tab ?? defaultEntryClassSettingsTabId;
    const queryClient = useQueryClient();
    const { isAdmin } = useAuthState();
    const items = ENTRY_CLASS_SETTINGS_ITEMS.filter(
        (item) => isAdmin || !item.adminOnly,
    );

    const {
        data: entryClass,
        isLoading,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useQuery(
        'get',
        '/entry-classes/{class_subtype}/',
        { params: { path: { class_subtype: subtype } } },
        {
            enabled: !!subtype,
            meta: {
                showErrorToast: false,
                suppressNotification: true,
            },
        },
    );

    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, entryClass);
    useDockPanelTab(
        { title: entryClass?.subtype || subtype, icon: 'manage-entry-classes' },
        !failed,
    );

    const changeTab = (tabId: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...(search as any), tab: tabId },
            replace: true,
        });
    };

    const currentTab =
        items.find((item) => item.id === tab) ??
        items.find((item) => item.id === defaultEntryClassSettingsTabId);
    const currentDescription = currentTab?.description ?? '';

    if (failed) {
        return (
            <LoadError
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The entry class you are looking for does not exist.'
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
            title={entryClass?.subtype || subtype}
            description={currentDescription || 'Manage entry class'}
            tabs={items}
            tab={currentTab?.id}
            onTabChange={changeTab}
            section={{
                title: currentTab?.label || 'Settings',
                description: currentDescription,
            }}
        >
            {currentTab?.id === 'history' ? (
                <HistoryTable contentType='entryclass' objectId={subtype} />
            ) : (
                <EntryClassForm
                    id={subtype}
                    onSaved={(newEntryClass: EntryClass) => {
                        if (
                            newEntryClass.subtype &&
                            newEntryClass.subtype !== subtype
                        ) {
                            queryClient.invalidateQueries({
                                queryKey: queryKeys.entryClasses.apiDetail(
                                    newEntryClass.subtype,
                                ),
                            });
                            router.navigate({
                                to: `/manage/entry-classes/${encodeURIComponent(newEntryClass.subtype)}` as any,
                            });
                        }
                    }}
                />
            )}
        </SettingsPageLayout>
    );
}
