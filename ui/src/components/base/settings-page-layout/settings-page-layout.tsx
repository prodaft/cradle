import type { Icon } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import {
    SettingsHeaderActionsProvider,
    SettingsHeaderActionsTarget,
} from '@/components/base/settings-header-actions/settings-header-actions';
import { Tabs } from '@/components/custom/tabs';
import PageBar from '@/components/layout/page-bar';
import { CardContent } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

interface SettingsTab {
    id: string;
    label: string;
    icon: Icon;
    destructive?: boolean;
}

const DESTRUCTIVE_TAB =
    'text-destructive hover:text-destructive data-active:text-destructive dark:text-destructive dark:hover:text-destructive dark:data-active:text-destructive';

interface SettingsPageLayoutProps {
    /** Page title, rendered in the default heading. */
    title?: ReactNode;
    /** Extra classes for the default heading. */
    titleClassName?: string;
    /** Replaces the default heading entirely. */
    heading?: ReactNode;
    description: ReactNode;
    /** Page bar buttons shown before the ones forms render there (e.g. Save). */
    actions?: ReactNode;
    /**
     * The page's `SettingsSection`s, listed in a sidebar (a tab bar in a narrow panel)
     * that scrolls to them; omit for a page with a single form.
     */
    sections?: readonly SettingsTab[];
    initialSection?: string;
    children: ReactNode;
}

/**
 * Forms render their Save buttons into the page bar through `SettingsHeaderActionsPortal`;
 * with sections, they make up one Save button that saves every changed section.
 */
export function SettingsPageLayout({
    title,
    titleClassName,
    heading,
    description,
    actions,
    sections,
    initialSection,
    children,
}: SettingsPageLayoutProps) {
    const { contentRef, activeSection, selectSection } = useSectionScroll(
        sections,
        initialSection,
    );

    const page = (
        <main
            data-layout='fixed'
            className={cn(
                'px-4 pt-4 pb-6 flex grow flex-col @7xl/content:mx-auto @7xl/content:w-full @7xl/content:max-w-7xl',
                // Not with sections: clipping would stop the section list sticking.
                !sections && 'overflow-hidden',
            )}
        >
            <div className='space-y-1'>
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
            <div
                className={cn(
                    '@container flex flex-1 flex-col space-y-2 mt-4',
                    !sections && 'overflow-hidden',
                )}
            >
                {sections && (
                    <SettingsTabList
                        items={sections}
                        value={activeSection}
                        onSelect={selectSection}
                        className='@2xl:hidden'
                    />
                )}
                <div
                    className={cn(
                        'flex w-full flex-1 gap-6 p-1',
                        !sections && 'overflow-y-hidden',
                    )}
                >
                    {sections && (
                        <SettingsTabList
                            items={sections}
                            value={activeSection}
                            onSelect={selectSection}
                            orientation='vertical'
                            className='sticky top-14 hidden self-start @2xl:block'
                        />
                    )}
                    <div className='flex min-w-0 flex-1 flex-col'>
                        <ScrollArea className='faded-bottom h-full w-full pb-12'>
                            <CardContent
                                ref={contentRef}
                                className={cn(
                                    'flex min-h-full flex-col px-0',
                                    sections && 'gap-10',
                                )}
                            >
                                {children}
                            </CardContent>
                        </ScrollArea>
                    </div>
                </div>
            </div>
        </main>
    );

    return (
        <SettingsHeaderActionsProvider combineSaves={sections !== undefined}>
            <div className='flex min-h-full flex-col'>
                <PageBar sticky>
                    {actions}
                    <SettingsHeaderActionsTarget />
                </PageBar>
                {page}
            </div>
        </SettingsHeaderActionsProvider>
    );
}

interface SettingsSectionProps {
    /** The section's id in the layout's `sections`. */
    id: string;
    title: ReactNode;
    description: ReactNode;
    children: ReactNode;
}

export function SettingsSection({
    id,
    title,
    description,
    children,
}: SettingsSectionProps) {
    const headingId = useId();

    return (
        <section
            data-settings-section={id}
            aria-labelledby={headingId}
            className='flex scroll-mt-14 flex-col'
        >
            <SectionHeading id={headingId} title={title} description={description} />
            {children}
        </section>
    );
}

export function SettingsSections({
    items,
    content,
}: {
    items: readonly (SettingsTab & { description: ReactNode })[];
    content: Record<string, ReactNode>;
}) {
    return items.map(({ id, label, description }) => (
        <SettingsSection key={id} id={id} title={label} description={description}>
            {content[id]}
        </SettingsSection>
    ));
}

function SectionHeading({
    id,
    title,
    description,
}: {
    id?: string;
    title: ReactNode;
    description: ReactNode;
}) {
    return (
        <>
            <div className='flex-none mb-4'>
                <h3 id={id} className='text-lg font-medium'>
                    {title}
                </h3>
                <p className='text-sm text-muted-foreground'>{description}</p>
            </div>
            <Separator
                data-orientation='horizontal'
                role='none'
                className='mb-4 flex-none'
            />
        </>
    );
}

interface SettingsTabListProps {
    items: readonly SettingsTab[];
    value?: string;
    /** Called on every click, the current section's included. */
    onSelect: (value: string) => void;
    orientation?: 'horizontal' | 'vertical';
    className?: string;
}

function SettingsTabList({
    items,
    value,
    onSelect,
    orientation = 'horizontal',
    className,
}: SettingsTabListProps) {
    return (
        <div className={className}>
            <Tabs value={value} orientation={orientation}>
                <TabsList
                    className={
                        orientation === 'horizontal'
                            ? 'flex-nowrap overflow-x-auto overflow-y-hidden w-full md:w-fit min-w-0 justify-start md:justify-center [&>button]:shrink-0 [&>button]:flex-none'
                            : 'w-48 gap-0.5 bg-transparent p-0'
                    }
                >
                    {items.map(({ id, label, icon: TabIcon, destructive }) => (
                        <TabsTrigger
                            key={id}
                            value={id}
                            onClick={() => onSelect(id)}
                            className={cn(
                                orientation === 'vertical' &&
                                    'h-9 flex-none gap-2.5 border-0 px-2.5 text-sm font-normal text-muted-foreground data-active:bg-muted data-active:font-medium dark:data-active:bg-muted',
                                destructive && DESTRUCTIVE_TAB,
                            )}
                        >
                            <TabIcon />
                            {label}
                        </TabsTrigger>
                    ))}
                </TabsList>
            </Tabs>
        </div>
    );
}

const SECTION_ATTRIBUTE = 'data-settings-section';

/** The dock panel: the page grows to its content, so its own ScrollArea never scrolls. */
function findScroller(element: HTMLElement) {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const { overflowY } = getComputedStyle(parent);
        const scrolls = overflowY === 'auto' || overflowY === 'scroll';
        if (scrolls && parent.scrollHeight > parent.clientHeight + 1) return parent;
    }
    return null;
}

/** Clear of the sticky page bar; 0 for the first section keeps the page heading in view. */
function sectionScrollTop(
    scroller: HTMLElement,
    content: HTMLElement,
    section: HTMLElement,
) {
    if (section === content.querySelector(`[${SECTION_ATTRIBUTE}]`)) return 0;
    return (
        section.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop -
        parseFloat(getComputedStyle(section).scrollMarginTop)
    );
}

function findSection(content: HTMLElement, id: string) {
    return content.querySelector<HTMLElement>(
        `[${SECTION_ATTRIBUTE}="${CSS.escape(id)}"]`,
    );
}

/**
 * The marked section is the last one that has reached the top, or the last section once
 * the page is scrolled to the end. A picked section, or the one the page opens on, stays
 * marked and in view while the content above it loads, until the user scrolls, clicks or
 * types.
 */
function useSectionScroll(
    sections: readonly SettingsTab[] | undefined,
    initialSection: string | undefined,
) {
    const contentRef = useRef<HTMLDivElement>(null);
    const pinnedRef = useRef(initialSection ?? null);
    const [marked, setMarked] = useState(initialSection);
    const enabled = sections !== undefined;

    useEffect(() => {
        const content = contentRef.current;
        if (!enabled || !content) return;

        const markScrolledSection = (event: Event) => {
            const scroller = event.target;
            if (pinnedRef.current !== null) return;
            if (!(scroller instanceof HTMLElement) || !scroller.contains(content))
                return;
            const all = [
                ...content.querySelectorAll<HTMLElement>(`[${SECTION_ATTRIBUTE}]`),
            ];
            const atEnd =
                scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
            const reached = all.filter(
                (section) =>
                    sectionScrollTop(scroller, content, section) <=
                    scroller.scrollTop + 1,
            );
            const current = atEnd ? all.at(-1) : (reached.at(-1) ?? all[0]);
            if (current)
                setMarked(current.getAttribute(SECTION_ATTRIBUTE) ?? undefined);
        };
        const keepPinnedInView = () => {
            const section =
                pinnedRef.current && findSection(content, pinnedRef.current);
            const scroller = section && findScroller(content);
            if (section && scroller) {
                scroller.scrollTop = sectionScrollTop(scroller, content, section);
            }
        };
        const unpin = () => {
            pinnedRef.current = null;
        };

        const userInput = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
        const options = { capture: true, passive: true };
        userInput.forEach((type) => document.addEventListener(type, unpin, options));
        document.addEventListener('scroll', markScrolledSection, options);
        const resizeObserver = new ResizeObserver(keepPinnedInView);
        resizeObserver.observe(content);

        return () => {
            userInput.forEach((type) =>
                document.removeEventListener(type, unpin, options),
            );
            document.removeEventListener('scroll', markScrolledSection, options);
            resizeObserver.disconnect();
        };
    }, [enabled]);

    const selectSection = (id: string) => {
        pinnedRef.current = id;
        setMarked(id);
        const content = contentRef.current;
        const section = content && findSection(content, id);
        const scroller = section && findScroller(content);
        if (!section || !scroller) return;
        const reducedMotion = window.matchMedia(
            '(prefers-reduced-motion: reduce)',
        ).matches;
        scroller.scrollTo({
            top: sectionScrollTop(scroller, content, section),
            behavior: reducedMotion ? 'auto' : 'smooth',
        });
    };

    const activeSection = sections?.some((section) => section.id === marked)
        ? marked
        : sections?.[0]?.id;

    return { contentRef, activeSection, selectSection };
}
