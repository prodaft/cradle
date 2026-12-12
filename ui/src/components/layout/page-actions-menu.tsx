import PageBarButton from '@/components/layout/page-bar-button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DotsThreeIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

/**
 * The "⋯" menu at the end of a page bar, holding the page's actions; its children are
 * the menu's items, groups and separators.
 */
export default function PageActionsMenu({ children }: { children: ReactNode }) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <PageBarButton label='Actions' data-testid='actions-dropdown-btn' />
                }
            >
                <DotsThreeIcon weight='bold' />
            </DropdownMenuTrigger>
            {/* Fits its widest item, 8rem at least; by default it is as wide as the icon trigger. */}
            <DropdownMenuContent align='end' className='w-max'>
                {children}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
