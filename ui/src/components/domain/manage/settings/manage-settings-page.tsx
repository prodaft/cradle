import {
    SettingsPageLayout,
    SettingsSections,
} from '@/components/base/settings-page-layout/settings-page-layout';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { useSearch } from '@tanstack/react-router';
import { Archive, FileText, Layers, Network, Search, UserPlus } from 'lucide-react';
import EntriesSettingsForm from './entries-settings-form';
import FileSettingsForm from './file-settings-form';
import GraphSettingsForm from './graph-settings-form';
import NoteSettingsForm from './note-settings-form';
import SearchSettingsForm from './search-settings-form';
import UserSettingsForm from './user-settings-form';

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

const MANAGE_SETTINGS_CONTENT = {
    note: <NoteSettingsForm />,
    files: <FileSettingsForm />,
    graph: <GraphSettingsForm />,
    entries: <EntriesSettingsForm />,
    search: <SearchSettingsForm />,
    users: <UserSettingsForm />,
};

export default function ManageSettingsPage() {
    useDockPanelTab({ title: 'Settings', icon: 'manage-settings' });
    const search = useSearch({ from: '/_authenticated/manage/_manage-auth/settings' });

    return (
        <SettingsPageLayout
            title='Settings'
            description='Manage system settings and configurations.'
            sections={MANAGE_SETTINGS_ITEMS}
            initialSection={search.tab}
        >
            <SettingsSections
                items={MANAGE_SETTINGS_ITEMS}
                content={MANAGE_SETTINGS_CONTENT}
            />
        </SettingsPageLayout>
    );
}
