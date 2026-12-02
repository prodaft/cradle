import { TooltipHint } from '@/components/custom/tooltip';
import SearchDialog from '@/components/domain/search/search-command';
import { setNavbarBreadcrumbSlot } from '@/components/layout/navbar/navbar-breadcrumb';
import { Button } from '@/components/ui/button';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import React, { useState } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';

/**
 * Navbar component - sidebar trigger, page breadcrumb, search and page actions
 */
export default function Navbar(): React.JSX.Element {
    const [isSearchOpen, setIsSearchOpen] = useState(false);

    // Match the typed character, not the physical key, so "/" works on every keyboard layout
    // (e.g. Shift+7 on German ones). Form fields and editors are skipped by default.
    useHotkeys('/', () => setIsSearchOpen(true), {
        useKey: true,
        ignoreModifiers: true,
        preventDefault: true,
    });

    return (
        <div className='relative flex h-14 items-center gap-3 p-4 sm:gap-4 border-b border-border shrink-0 md:rounded-tl-xl md:rounded-tr-xl'>
            <SidebarTrigger className='-ml-1' />
            <TooltipHint label='Search' shortcut='/'>
                <Button
                    variant='ghost'
                    size='icon-sm'
                    onClick={() => setIsSearchOpen(true)}
                    aria-label='Search'
                    className='-ml-2'
                >
                    <MagnifyingGlassIcon weight='bold' />
                </Button>
            </TooltipHint>
            {/* Portal target for the page breadcrumb */}
            <div
                id='navbar-breadcrumb'
                ref={setNavbarBreadcrumbSlot}
                className='flex min-w-0 items-center'
            />
            {/* Portal target for page-specific actions */}
            <div id='navbar-actions' className='ml-auto flex items-center gap-2' />
            <SearchDialog
                isOpen={isSearchOpen}
                onClose={() => setIsSearchOpen(false)}
            />
        </div>
    );
}
