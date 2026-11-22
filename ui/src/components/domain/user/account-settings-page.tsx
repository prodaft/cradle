import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import {
    ClockCounterClockwiseIcon,
    PencilSimpleIcon,
    UserIcon,
} from '@phosphor-icons/react';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { Link, Lock, Palette } from 'lucide-react';
import AccountAppearanceForm from './account-appearance-form';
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
        description: 'Choose the color theme for this browser',
    },
    {
        id: 'editor',
        label: 'Editor',
        icon: PencilSimpleIcon,
        description: 'Configure editor behavior, templates, and snippets',
    },
];

const defaultAccountSettingsTabId = ACCOUNT_SETTINGS_ITEMS[0]?.id ?? 'account';

interface AccountSettingsProps {
    target?: string;
}

export default function AccountSettingsPage({ target = 'me' }: AccountSettingsProps) {
    useDockPanelTab({
        title: target === 'me' ? 'Account: Settings' : 'Manage: Account',
        icon: target === 'me' ? 'account-settings' : 'manage-users',
    });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ from: '/_authenticated/settings' });

    const tab = (search as any)?.tab ?? defaultAccountSettingsTabId;

    const changeTab = (tabId: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...(search as any), tab: tabId },
            replace: true,
        });
    };

    const settingsItems =
        target === 'me'
            ? ACCOUNT_SETTINGS_ITEMS
            : ACCOUNT_SETTINGS_ITEMS.filter((item) => item.id !== 'appearance');

    const currentTab =
        settingsItems.find((item) => item.id === tab) ??
        settingsItems.find((item) => item.id === defaultAccountSettingsTabId);

    return (
        <SettingsPageLayout
            fill={false}
            title='Settings'
            description='Manage your account settings and set e-mail preferences.'
            tabs={settingsItems}
            tab={tab}
            onTabChange={changeTab}
            section={{
                title: currentTab?.label || 'Settings',
                description: currentTab?.description ?? '',
            }}
        >
            {tab === 'account' && <AccountProfile />}
            {tab === 'security' && <AccountSecurityActions target={target} />}
            {tab === 'sessions' && <ActiveSessions userId={target} />}
            {tab === 'oauth' && <AccountOAuthList target={target} />}
            {tab === 'appearance' && target === 'me' && <AccountAppearanceForm />}
            {tab === 'editor' && <AccountEditorForm target={target} />}
        </SettingsPageLayout>
    );
}
