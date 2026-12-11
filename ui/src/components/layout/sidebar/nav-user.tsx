import { Badge } from '@/components/custom/badge';
import { useAuthActions, useAuthState } from '@/hooks/auth/use-auth';
import { $api } from '@services/openapi/client';
import { useRouter } from '@tanstack/react-router';
import upperFirst from 'lodash/upperFirst';
import { LogOut, Settings, User } from 'lucide-react';

import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    useSidebar,
} from '@/components/ui/sidebar';

export function NavUser() {
    const { isMobile, setOpenMobile } = useSidebar();
    const { isLoggedIn } = useAuthActions();
    const { role } = useAuthState();
    const { data: profile } = $api.useQuery(
        'get',
        '/users/{user_id}/',
        { params: { path: { user_id: 'me' } } },
        { enabled: isLoggedIn(), meta: { showErrorToast: false } },
    );
    const { logOut } = useAuthActions();
    const router = useRouter();

    const handleLogout = async () => {
        await logOut();
        router.navigate({ to: '/login' });
    };

    const handleSettings = () => {
        setOpenMobile(false);
        router.navigate({ to: '/settings' });
    };

    const getRoleBadgeVariant = (role?: string) => {
        switch (role) {
            case 'admin':
                return 'destructive';
            case 'author':
                return 'default';
            case 'manager':
                return 'secondary';
            default:
                return 'outline';
        }
    };

    return (
        <SidebarMenu>
            <SidebarMenuItem>
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <SidebarMenuButton
                                size='lg'
                                className='data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center'
                                aria-label={`User menu for ${profile?.username || 'User'}`}
                            />
                        }
                    >
                        <User />
                        <div className='grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden'>
                            <div className='flex items-center gap-2'>
                                <span className='truncate font-medium'>
                                    {profile?.username || 'User'}
                                </span>
                                {role && (
                                    <Badge
                                        variant={getRoleBadgeVariant(role)}
                                        size='sm'
                                    >
                                        {upperFirst(role)}
                                    </Badge>
                                )}
                            </div>
                            <span className='truncate text-xs'>
                                {profile?.email || ''}
                            </span>
                        </div>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                        className='min-w-56 rounded-lg [&_[data-slot=dropdown-menu-item][data-variant=default]_svg]:text-sidebar-foreground'
                        side={isMobile ? 'bottom' : 'right'}
                        align='end'
                        sideOffset={4}
                    >
                        {/* The desktop rail has no room for the user info, so the menu
                            shows it */}
                        {!isMobile && (
                            <>
                                <DropdownMenuItem className='hover:bg-transparent focus:bg-transparent'>
                                    <User />
                                    <div className='grid flex-1 text-left text-sm leading-tight'>
                                        <div className='flex items-center gap-2'>
                                            <span className='truncate font-medium'>
                                                {profile?.username || 'User'}
                                            </span>
                                            {role && (
                                                <Badge
                                                    variant={getRoleBadgeVariant(role)}
                                                    size='sm'
                                                >
                                                    {upperFirst(role)}
                                                </Badge>
                                            )}
                                        </div>
                                        <span className='truncate text-xs'>
                                            {profile?.email || ''}
                                        </span>
                                    </div>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                            </>
                        )}
                        <DropdownMenuItem onClick={handleSettings}>
                            <Settings />
                            Settings
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant='destructive' onClick={handleLogout}>
                            <LogOut />
                            Sign out
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </SidebarMenuItem>
        </SidebarMenu>
    );
}
