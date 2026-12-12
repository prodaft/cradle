import PageLoader from '@/components/base/page-loader/page-loader';
import NotificationsPanel from '@/components/domain/notifications/notifications-panel';
import SearchDialog from '@/components/domain/search/search-command';
import { AppDockviewShell } from '@/components/layout/app-dockview-shell';
import { AppSidebar } from '@/components/layout/sidebar/app-sidebar';
import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
} from '@/components/ui/resizable';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { useAuthActions, useAuthState } from '@/hooks/auth/use-auth';
import { useNotificationSocket } from '@/hooks/use-notification-socket';
import { $api } from '@services/openapi/client';

import React, { useState } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';

/**
 * MainLayout component - The main layout that includes sidebar and content area
 *
 * This component provides the main structure for authenticated pages with:
 * - Left sidebar (an icon rail on desktop, a sheet on phones) with search and navigation
 * - Content area with Dockview (VS Code–style tabs / splits) hosting the route outlet
 * - The "/" search shortcut
 *
 * @example
 * ```tsx
 * <MainLayout />
 * ```
 */
export default function MainLayout(): React.JSX.Element {
    const { isInitializing } = useAuthState();
    const { isLoggedIn } = useAuthActions();
    const [showNotifications, setShowNotifications] = useState(false);
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const loggedIn = !isInitializing && isLoggedIn();
    const notificationsReady = useNotificationSocket(loggedIn);

    const { data: unreadNotifications } = $api.useQuery(
        'get',
        '/notifications/unread-count/',
        undefined,
        { enabled: loggedIn && notificationsReady },
    );
    const unreadNotificationsCount = unreadNotifications?.count ?? 0;

    useHotkeys('/', () => setIsSearchOpen(true), {
        useKey: true,
        ignoreModifiers: true,
        preventDefault: true,
    });

    const handleNotifications = () => {
        setShowNotifications(!showNotifications);
    };

    if (isInitializing) {
        return <PageLoader fill='screen' />;
    }

    return (
        <SidebarProvider open={false}>
            {/* Sidebar */}
            <AppSidebar
                onSearchClick={() => setIsSearchOpen(true)}
                onNotificationsClick={handleNotifications}
                unreadNotificationsCount={unreadNotificationsCount}
            />

            <SidebarInset className='overflow-hidden'>
                {/* Content: Dockview editor area (tabs, drag/split, + / split actions) */}
                <div className='relative min-h-0 flex-1 overflow-hidden'>
                    <AppDockviewShell />

                    {/* Notifications Panel - Overlay */}
                    {showNotifications && (
                        <ResizablePanelGroup
                            orientation='horizontal'
                            className='absolute inset-0 z-50'
                        >
                            <ResizablePanel
                                defaultSize='75%'
                                minSize='50%'
                                className='cursor-pointer bg-black/50'
                                onClick={() => setShowNotifications(false)}
                            />
                            <ResizableHandle
                                withHandle
                                className='bg-muted hover:bg-primary transition-colors'
                            />
                            <ResizablePanel
                                defaultSize='25%'
                                minSize='25%'
                                maxSize='45%'
                                className='bg-card overflow-hidden border-l border-border shadow-xl'
                            >
                                <NotificationsPanel
                                    unreadCount={unreadNotificationsCount}
                                    onClose={() => setShowNotifications(false)}
                                />
                            </ResizablePanel>
                        </ResizablePanelGroup>
                    )}
                </div>
            </SidebarInset>
            <SearchDialog
                isOpen={isSearchOpen}
                onClose={() => setIsSearchOpen(false)}
            />
        </SidebarProvider>
    );
}
