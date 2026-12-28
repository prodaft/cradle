import {
    SettingsPageLayout,
    SettingsSections,
} from '@/components/base/settings-page-layout/settings-page-layout';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import {
    ClockCounterClockwiseIcon,
    PencilSimpleIcon,
    UserIcon,
    WarningIcon,
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { useSearch } from '@tanstack/react-router';
import { Link, Lock, Palette } from 'lucide-react';
import type { ReactNode } from 'react';
import AccountAppearanceForm from './account-appearance-form';
import AccountDangerZone from './account-danger-zone';
import AccountEditorForm from './account-editor-form';
import AccountOAuthList from './account-oauth-list';
import AccountProfile from './account-profile';
import AccountSecurityActions from './account-security-actions';
import ActiveSessions from './active-sessions';

const ACCOUNT_SETTINGS_ITEMS = [
    {
        id: 'account',
        label: 'Account',
        icon: UserIcon,
        description: 'Account identity and team membership',
    },
    {
        id: 'security',
        label: 'Security',
        icon: Lock,
        description: 'Authentication, API keys, and account security',
    },
    {
        id: 'sessions',
        label: 'Sessions',
        icon: ClockCounterClockwiseIcon,
        description: 'Manage your active sessions across devices',
    },
    {
        id: 'oauth',
        label: 'OAuth',
        icon: Link,
        description: 'Link or unlink external identity providers',
    },
    {
        id: 'appearance',
        label: 'Appearance',
        icon: Palette,
        description: 'Color theme for this browser, and how dates are shown',
    },
    {
        id: 'editor',
        label: 'Editor',
        icon: PencilSimpleIcon,
        description: 'Configure editor behavior, templates, and snippets',
    },
    {
        id: 'danger-zone',
        label: 'Danger zone',
        icon: WarningIcon,
        description: "Actions that can't be undone",
        destructive: true,
    },
];

interface AccountSettingsProps {
    target?: string;
}

export default function AccountSettingsPage({ target = 'me' }: AccountSettingsProps) {
    useDockPanelTab({
        title: target === 'me' ? 'Settings' : 'Account',
        icon: target === 'me' ? 'account-settings' : 'manage-users',
    });
    const search = useSearch({ from: '/_authenticated/settings' });

    const configQuery = $api.useQuery('get', '/auth/config/', undefined, {
        select: (config) => config.oauth_methods,
    });
    const oauthMethods = configQuery.data ?? [];

    const settingsItems = ACCOUNT_SETTINGS_ITEMS.filter(
        (item) =>
            (item.id !== 'oauth' || oauthMethods.length > 0) &&
            (item.id !== 'appearance' || target === 'me'),
    );

    const sectionContent: Record<string, ReactNode> = {
        account: <AccountProfile />,
        security: <AccountSecurityActions target={target} />,
        sessions: <ActiveSessions userId={target} />,
        oauth: <AccountOAuthList target={target} oauthMethods={oauthMethods} />,
        appearance: <AccountAppearanceForm />,
        editor: <AccountEditorForm target={target} />,
        'danger-zone': <AccountDangerZone target={target} />,
    };

    return (
        <SettingsPageLayout
            title='Settings'
            description='Manage your account settings and preferences.'
            sections={settingsItems}
            initialSection={search.tab}
        >
            <SettingsSections items={settingsItems} content={sectionContent} />
        </SettingsPageLayout>
    );
}
