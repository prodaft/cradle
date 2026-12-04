import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import {
    SettingsHeaderActionsProvider,
    SettingsHeaderActionsTarget,
} from '@/components/base/settings-header-actions/settings-header-actions';
import { CardContent } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

interface SettingsTab {
    id: string;
    label: string;
    icon: Icon;
}

interface SettingsPageLayoutProps {
    /** Page title, rendered in the default heading. */
    title?: ReactNode;
    /** Extra classes for the default heading. */
    titleClassName?: string;
    /** Replaces the default heading entirely. */
    heading?: ReactNode;
    /** Extra classes for the block holding the heading and description. */
    headingClassName?: string;
    description: ReactNode;
    /** Header buttons shown before the portal target that forms fill (e.g. Save). */
    actions?: ReactNode;
    /** Tab list; omit for a page with a single section, which then shows no tab bar. */
    tabs?: readonly SettingsTab[];
    tab?: string;
    onTabChange?: (tab: string) => void;
    /** Heading and separator above the tab content; omit for none. */
    section?: { title: ReactNode; description: ReactNode };
    /** Extra classes for the tab content container. */
    contentClassName?: string;
    /** Wrap the page in a full-size container (default true). */
    fill?: boolean;
    children: ReactNode;
}

/**
 * Shell of a settings page: heading, description and header actions, an optional tab
 * list, and the scrolling content. Forms render their Save buttons into the header
 * through `SettingsHeaderActionsPortal`.
 */
export function SettingsPageLayout({
    title,
    titleClassName,
    heading,
    headingClassName,
    description,
    actions,
    tabs,
    tab,
    onTabChange,
    section,
    contentClassName,
    fill = true,
    children,
}: SettingsPageLayoutProps) {
    const page = (
        <main
            data-layout='fixed'
            className='px-4 pt-4 pb-6 flex grow flex-col overflow-hidden @7xl/content:mx-auto @7xl/content:w-full @7xl/content:max-w-7xl'
        >
            <div className='flex flex-wrap items-end justify-between gap-2'>
                <div className={cn('space-y-1', headingClassName)}>
                    {heading ?? (
                        <h2
                            className={cn(
                                'text-2xl font-bold tracking-tight',
                                titleClassName,
                            )}
                        >
                            {title}
                        </h2>
                    )}
                    <p className='text-muted-foreground'>{description}</p>
                </div>
                {actions ? (
                    <div className='flex items-center gap-2'>
                        {actions}
                        <SettingsHeaderActionsTarget />
                    </div>
                ) : (
                    <SettingsHeaderActionsTarget />
                )}
            </div>
            <div className='flex flex-1 flex-col space-y-2 overflow-hidden mt-4'>
                {tabs && (
                    <Tabs value={tab} onValueChange={onTabChange}>
                        <TabsList className='flex-nowrap overflow-x-auto overflow-y-hidden w-full md:w-fit min-w-0 justify-start md:justify-center [&>button]:shrink-0 [&>button]:flex-none'>
                            {tabs.map((item) => {
                                const TabIcon = item.icon;
                                return (
                                    <TabsTrigger key={item.id} value={item.id}>
                                        <TabIcon />
                                        {item.label}
                                    </TabsTrigger>
                                );
                            })}
                        </TabsList>
                    </Tabs>
                )}
                <div className='flex w-full overflow-y-hidden p-1'>
                    <div className='flex flex-1 flex-col'>
                        <ScrollArea className='faded-bottom h-full w-full pb-12'>
                            <CardContent className={cn('px-0', contentClassName)}>
                                {section && (
                                    <>
                                        <div className='flex-none mb-4'>
                                            <h3 className='text-lg font-medium'>
                                                {section.title}
                                            </h3>
                                            <p className='text-sm text-muted-foreground'>
                                                {section.description}
                                            </p>
                                        </div>
                                        <Separator
                                            data-orientation='horizontal'
                                            role='none'
                                            className='mb-4 flex-none'
                                        />
                                    </>
                                )}
                                {children}
                            </CardContent>
                        </ScrollArea>
                    </div>
                </div>
            </div>
        </main>
    );

    return (
        <SettingsHeaderActionsProvider>
            {fill ? <div className='w-full h-full'>{page}</div> : page}
        </SettingsHeaderActionsProvider>
    );
}
