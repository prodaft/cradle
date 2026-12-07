import { Badge } from '@/components/custom/badge';
import { TooltipHint } from '@/components/custom/tooltip';
import { alsoEditingLabel } from '@/components/layout/dock-panel-tab-context';
import PageBar from '@/components/layout/page-bar';
import PageBarButton from '@/components/layout/page-bar-button';
import {
    Avatar,
    AvatarFallback,
    AvatarGroup,
    AvatarGroupCount,
} from '@/components/ui/avatar';
import { Separator } from '@/components/ui/separator';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { LivePeer } from '@/lib/editor/sync/remote-cursors';
import {
    BookOpenIcon,
    InfoIcon,
    LinkSimpleIcon,
    PaperclipIcon,
    PencilSimpleIcon,
    ShareNetworkIcon,
    TreeViewIcon,
    type Icon,
} from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import {
    SIDEBAR_SECTION_TITLES,
    SIDEBAR_SECTIONS,
    type SidebarSection,
} from './constants';

const MAX_LIVE_AVATARS = 3;

const SIDEBAR_SECTION_ICONS: Record<SidebarSection, Icon> = {
    outline: TreeViewIcon,
    files: PaperclipIcon,
    references: LinkSimpleIcon,
};

interface NoteBarProps {
    /** Other people in the note's live session. */
    liveUsers: LivePeer[];
    /** Whether the editor, and with it the editor mode button and sidebar, is showing. */
    isContentView: boolean;
    /** Null hides the editor mode button; false shows a "Read only" badge instead. */
    isWritable: boolean | null;
    enableEditing: boolean;
    setEnableEditing: (enabled: boolean) => void;
    /** Sidebar sections showing, top to bottom; empty when the sidebar is closed. */
    sidebarSections: SidebarSection[];
    /** Takes the sections with one added at the end or one taken out. */
    setSidebarSections: (sections: SidebarSection[]) => void;
    onAbout?: () => void;
    onShare?: () => void;
    /** The overflow menu, last in the bar. */
    actions?: ReactNode;
}

/**
 * The bar at the top of a note's dock panel: where the note is, and its actions. Each
 * panel has its own, so a split shows the actions of every note in it.
 */
export default function NoteBar({
    liveUsers,
    isContentView,
    isWritable,
    enableEditing,
    setEnableEditing,
    sidebarSections,
    setSidebarSections,
    onAbout,
    onShare,
    actions,
}: NoteBarProps) {
    const editorModeLabel = enableEditing ? 'Editing view' : 'Reading view';
    return (
        <PageBar>
            {liveUsers.length > 0 && (
                <TooltipHint label={alsoEditingLabel(liveUsers.map((p) => p.username))}>
                    <AvatarGroup
                        className='mr-1 cursor-default'
                        data-testid='live-peers'
                    >
                        {liveUsers.slice(0, MAX_LIVE_AVATARS).map((p) => (
                            <Avatar key={p.username} size='sm'>
                                <AvatarFallback
                                    className='text-[0.625rem] font-semibold text-white'
                                    style={{ backgroundColor: p.color }}
                                >
                                    {p.username.charAt(0).toUpperCase()}
                                </AvatarFallback>
                            </Avatar>
                        ))}
                        {liveUsers.length > MAX_LIVE_AVATARS && (
                            <AvatarGroupCount>
                                +{liveUsers.length - MAX_LIVE_AVATARS}
                            </AvatarGroupCount>
                        )}
                    </AvatarGroup>
                </TooltipHint>
            )}
            {isContentView && isWritable === true && (
                <PageBarButton
                    label={editorModeLabel}
                    onClick={() => setEnableEditing(!enableEditing)}
                    data-testid='edit-mode-toggle-btn'
                >
                    {enableEditing ? (
                        <PencilSimpleIcon weight='bold' />
                    ) : (
                        <BookOpenIcon weight='bold' />
                    )}
                </PageBarButton>
            )}
            {isContentView && isWritable === false && (
                <Badge variant='secondary'>Read only</Badge>
            )}
            {isContentView && (
                <>
                    <Separator orientation='vertical' className='mx-1 my-auto h-4' />
                    {/* One tab stop; arrow keys move between the sections. */}
                    <ToggleGroup
                        multiple
                        size='sm'
                        spacing={1}
                        value={sidebarSections}
                        onValueChange={(sections) =>
                            setSidebarSections(sections as SidebarSection[])
                        }
                        aria-label='Sidebar sections'
                    >
                        {SIDEBAR_SECTIONS.map((section) => {
                            const SectionIcon = SIDEBAR_SECTION_ICONS[section];
                            const title = SIDEBAR_SECTION_TITLES[section];
                            return (
                                <TooltipHint key={section} label={title}>
                                    <ToggleGroupItem
                                        value={section}
                                        aria-label={title}
                                        className='w-7 px-0 text-muted-foreground aria-pressed:text-foreground'
                                        data-testid={`toggle-${section}`}
                                    >
                                        <SectionIcon weight='bold' />
                                    </ToggleGroupItem>
                                </TooltipHint>
                            );
                        })}
                    </ToggleGroup>
                    <Separator orientation='vertical' className='mx-1 my-auto h-4' />
                </>
            )}
            {onAbout && (
                <PageBarButton
                    label='About'
                    onClick={onAbout}
                    data-testid='about-note-btn'
                >
                    <InfoIcon weight='bold' />
                </PageBarButton>
            )}
            {onShare && (
                <PageBarButton
                    label='Share'
                    onClick={onShare}
                    data-testid='share-note-btn'
                >
                    <ShareNetworkIcon weight='bold' />
                </PageBarButton>
            )}
            {actions}
        </PageBar>
    );
}
