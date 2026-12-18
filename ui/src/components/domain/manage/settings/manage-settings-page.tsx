import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { Archive, FileText, Layers, Network, Search, UserPlus } from 'lucide-react';
import React from 'react';
import EntriesSettingsForm from './entries-settings-form';
import FileSettingsForm from './file-settings-form';
import GraphSettingsForm from './graph-settings-form';
import NoteSettingsForm from './note-settings-form';
import SearchSettingsForm from './search-settings-form';
import UserSettingsForm from './user-settings-form';

const MANAGE_SETTINGS_COMPONENTS: Record<string, React.ComponentType> = {
    note: NoteSettingsForm,
    files: FileSettingsForm,
    graph: GraphSettingsForm,
    entries: EntriesSettingsForm,
    search: SearchSettingsForm,
    users: UserSettingsForm,
};

const MANAGE_SETTINGS_ITEMS = [
    {
        id: 'note',
        label: 'Note',
        icon: FileText,
        description: 'Configure note-related settings and preferences',
    },
    {
        id: 'files',
        label: 'File',
        icon: Archive,
        description: 'Manage file upload and storage settings',
    },
    {
        id: 'graph',
        label: 'Graph',
        icon: Network,
        description: 'Maintenance tasks for the knowledge graph',
    },
    {
        id: 'entries',
        label: 'Entry',
        icon: Layers,
        description: 'Maintenance tasks for entry access and unreferenced artifacts',
    },
    {
        id: 'search',
        label: 'Search',
        icon: Search,
        description: 'Control what note search reveals',
    },
    {
        id: 'users',
        label: 'User',
        icon: UserPlus,
        description: 'Configure user registration and account settings',
    },
] as const;

const VALID_TAB_IDS = new Set(
    MANAGE_SETTINGS_ITEMS.map((item) => item.id),
) as Set<string>;

export default function ManageSettingsPage() {
    useDockPanelTab({ title: 'Settings', icon: 'manage-settings' });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ from: '/_authenticated/manage/_manage-auth/settings' });

    const rawTab = search?.tab;
    const tab =
        rawTab && VALID_TAB_IDS.has(rawTab) ? rawTab : MANAGE_SETTINGS_ITEMS[0].id;

    const changeTab = (tabId: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { tab: tabId } as any,
            replace: true,
        });
    };

    const ActiveSettingsComponent = tab ? MANAGE_SETTINGS_COMPONENTS[tab] : null;
    const currentTab =
        MANAGE_SETTINGS_ITEMS.find((item) => item.id === tab) ||
        MANAGE_SETTINGS_ITEMS[0];
    const currentDescription = currentTab?.description ?? '';

    return (
        <SettingsPageLayout
            title='Settings'
            description='Manage system settings and configurations.'
            tabs={MANAGE_SETTINGS_ITEMS}
            tab={tab}
            onTabChange={changeTab}
            section={{
                title: currentTab?.label || 'Settings',
                description: currentDescription,
            }}
        >
            {ActiveSettingsComponent ? (
                <ActiveSettingsComponent />
            ) : (
                <div className='flex items-center justify-center py-12'>
                    <div className='text-center'>
                        <p className='text-muted-foreground'>
                            Select a setting to configure
                        </p>
                    </div>
                </div>
            )}
        </SettingsPageLayout>
    );
}
