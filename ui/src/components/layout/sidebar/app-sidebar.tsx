import Logo from '@/components/base/logo/logo';
import { useAuthState } from '@/hooks/auth/use-auth';
import { $api } from '@services/openapi/client';
import { Link, useMatchRoute } from '@tanstack/react-router';
import {
    Archive,
    Bell,
    BookOpen,
    Building2,
    Crown,
    Database,
    FileBarChart,
    FileCog,
    FileText,
    HelpCircle,
    House,
    Layers,
    Link2,
    Network,
    Search,
    Sparkles,
    Users,
    UsersRound,
    Wrench,
} from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/custom/badge';
import { NavMain } from '@/components/layout/sidebar/nav-main';
import { NavUser } from '@/components/layout/sidebar/nav-user';
import { Kbd } from '@/components/ui/kbd';
import {
    Sidebar,
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    useSidebar,
} from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';

interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
    onSearchClick?: () => void;
    onNotificationsClick?: () => void;
    unreadNotificationsCount?: number;
}

export function AppSidebar({
    onSearchClick,
    onNotificationsClick,
    unreadNotificationsCount = 0,
    ...props
}: AppSidebarProps) {
    const matchRoute = useMatchRoute();
    const { isManager, isAdmin } = useAuthState();
    const { isMobile, setOpenMobile } = useSidebar();
    const isCollapsed = !isMobile;
    const hasUnreadNotifications = unreadNotificationsCount > 0;
    const unreadCountLabel =
        unreadNotificationsCount > 9 ? '9+' : String(unreadNotificationsCount);

    const isActive = (to: string) => !!matchRoute({ to });

    const closeSheetOnLink = (event: React.MouseEvent) => {
        if ((event.target as Element).closest('a[href]')) setOpenMobile(false);
    };

    const manageRoutes = [
        '/manage',
        '/manage/entities',
        '/manage/entry-classes',
        '/manage/type-mappings',
        '/manage/teams',
        '/manage/users',
        '/manage/enrichment',
        '/manage/report-templates',
        '/manage/settings',
    ];
    const isManageActive = manageRoutes.some(isActive);

    const { data: myTeams } = $api.useQuery(
        'get',
        '/teams/',
        { params: { query: { mine: true, page_size: 200 } } },
        { enabled: !isManager },
    );
    const leadsTeam =
        !isManager && !!myTeams?.results?.some((team) => team.my_role === 'lead');

    const isProd = import.meta.env.VITE_ENV === 'production';

    const navMain = [
        {
            title: 'Home',
            url: '/home',
            icon: House,
            isActive: isActive('/home'),
        },
        {
            title: 'Notes',
            url: '/notes',
            icon: FileText,
            isActive: isActive('/notes'),
        },
        {
            title: 'Files',
            url: '/files',
            icon: Archive,
            isActive: isActive('/files'),
        },
        {
            title: 'Digest Data',
            url: '/digest-data',
            icon: Database,
            isActive: isActive('/digest-data'),
        },
        {
            title: 'Reports',
            url: '/reports',
            icon: FileBarChart,
            isActive: isActive('/reports'),
        },
        ...(isProd
            ? []
            : [
                  {
                      title: 'Enrichment',
                      url: '/enrichment',
                      icon: Sparkles,
                      isActive: isActive('/enrichment'),
                  },
                  {
                      title: 'Knowledge Graph',
                      url: '/knowledge-graph',
                      icon: Network,
                      isActive: isActive('/knowledge-graph'),
                  },
              ]),
    ];

    return (
        <Sidebar collapsible='icon' {...props}>
            <SidebarHeader
                onClick={closeSheetOnLink}
                className={`pt-4 ${isCollapsed ? 'items-center' : 'px-4'}`}
            >
                <Link to='/home'>
                    <Logo text={!isCollapsed} height={isCollapsed ? '24px' : '36px'} />
                </Link>
            </SidebarHeader>
            <SidebarContent onClick={closeSheetOnLink}>
                <SidebarGroup>
                    <SidebarMenu>
                        <SidebarMenuItem>
                            <SidebarMenuButton
                                tooltip={{
                                    children: (
                                        <>
                                            Search
                                            <Kbd>/</Kbd>
                                        </>
                                    ),
                                }}
                                onClick={() => {
                                    setOpenMobile(false);
                                    onSearchClick?.();
                                }}
                            >
                                <Search aria-hidden />
                                <span>Search</span>
                            </SidebarMenuButton>
                        </SidebarMenuItem>
                    </SidebarMenu>
                </SidebarGroup>
                <NavMain items={navMain} showLabel label='General' />
                <NavMain
                    items={[
                        ...(isManager
                            ? [
                                  {
                                      title: 'Manage',
                                      url: '/manage',
                                      icon: Crown,
                                      isActive: isManageActive,
                                      items: [
                                          {
                                              title: 'Entry Classes',
                                              url: '/manage/entry-classes',
                                              icon: Layers,
                                          },
                                          {
                                              title: 'Entities',
                                              url: '/manage/entities',
                                              icon: Building2,
                                          },
                                          {
                                              title: 'Type Mappings',
                                              url: '/manage/type-mappings',
                                              icon: Link2,
                                          },
                                          {
                                              title: 'Teams',
                                              url: '/manage/teams',
                                              icon: UsersRound,
                                          },
                                          ...(isAdmin
                                              ? [
                                                    {
                                                        title: 'Users',
                                                        url: '/manage/users',
                                                        icon: Users,
                                                    },
                                                    {
                                                        title: 'Enrichment',
                                                        url: '/manage/enrichment',
                                                        icon: Sparkles,
                                                    },
                                                    {
                                                        title: 'Report Templates',
                                                        url: '/manage/report-templates',
                                                        icon: FileCog,
                                                    },
                                                    {
                                                        title: 'Settings',
                                                        url: '/manage/settings',
                                                        icon: Wrench,
                                                    },
                                                ]
                                              : []),
                                      ],
                                  },
                              ]
                            : leadsTeam
                              ? [
                                    {
                                        title: 'Teams',
                                        url: '/manage/teams',
                                        icon: UsersRound,
                                        isActive: isActive('/manage/teams'),
                                    },
                                ]
                              : []),
                        {
                            title: 'Documentation',
                            url: 'https://cradle.sh/docs/',
                            icon: BookOpen,
                            isActive: false,
                        },
                        {
                            title: 'Help',
                            url: 'https://github.com/prodaft/cradle/issues',
                            icon: HelpCircle,
                            isActive: false,
                        },
                    ]}
                    showLabel
                    label='Other'
                />
            </SidebarContent>
            <SidebarFooter>
                <SidebarMenu>
                    <SidebarMenuItem>
                        <SidebarMenuButton
                            tooltip='Notifications'
                            onClick={() => {
                                setOpenMobile(false);
                                onNotificationsClick?.();
                            }}
                            className={cn(
                                hasUnreadNotifications &&
                                    isCollapsed &&
                                    'overflow-visible',
                            )}
                        >
                            <span className='relative inline-flex size-4 shrink-0 items-center justify-center'>
                                <Bell aria-hidden />
                                {hasUnreadNotifications && isCollapsed ? (
                                    <Badge
                                        size='sm'
                                        className='pointer-events-none absolute right-0 top-0 z-10 min-w-4 translate-x-[58%] -translate-y-[58%] border-2 border-sidebar px-0.5 font-semibold tabular-nums'
                                        aria-label={`${unreadNotificationsCount} unread notifications`}
                                    >
                                        {unreadCountLabel}
                                    </Badge>
                                ) : null}
                            </span>
                            <span>Notifications</span>
                            {hasUnreadNotifications && !isCollapsed ? (
                                <Badge className='ml-auto tabular-nums'>
                                    {unreadCountLabel}
                                </Badge>
                            ) : null}
                        </SidebarMenuButton>
                    </SidebarMenuItem>
                </SidebarMenu>
                <NavUser />
            </SidebarFooter>
        </Sidebar>
    );
}
