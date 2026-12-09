import PageActionsMenu from '@/components/layout/page-actions-menu';
import {
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
} from '@/components/ui/dropdown-menu';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Spinner } from '@/components/ui/spinner';
import {
    ArrowClockwiseIcon,
    ArrowsLeftRightIcon,
    ClockCounterClockwiseIcon,
    CodeIcon,
    ExportIcon,
    EyeSlashIcon,
    FileTextIcon,
    GraphIcon,
    LightbulbIcon,
    MagnifyingGlassIcon,
    PaperPlaneTiltIcon,
    ShareNetworkIcon,
    SparkleIcon,
    TrashIcon,
} from '@phosphor-icons/react';
import { ViewMode } from './constants';

const RICH_EDITOR = 'rich-editor';
const SOURCE_EDITOR = 'source-editor';

interface ActionsDropdownProps {
    activeView: ViewMode;
    richEditor: boolean;
    enableEditing: boolean;
    setActiveView: (view: ViewMode) => void;
    setRichEditor: (rich: boolean) => void;
    isLspLoaded: boolean;
    smartLink: (addTimestamps: boolean) => void;
    isAdmin: boolean;
    relink: () => void;
    isFleeting: boolean;
    isAuthor: boolean;
    share: () => void;
    publish: () => void;
    isSaving: boolean;
    exportReport: () => void;
    confirmDelete: () => void;
    canUnpublish: boolean;
    confirmUnpublish: () => void;
    isWritable: boolean;
    find: () => void;
    replace: () => void;
    enrich: () => void;
}

/**
 * Overflow menu of the note bar: views, editor tools, sharing, publishing, export and delete.
 */
export default function ActionsDropdown({
    activeView,
    richEditor,
    enableEditing,
    setActiveView,
    setRichEditor,
    isLspLoaded,
    smartLink,
    isAdmin,
    relink,
    isFleeting,
    isAuthor,
    share,
    publish,
    isSaving,
    exportReport,
    confirmDelete,
    canUnpublish,
    confirmUnpublish,
    isWritable,
    find,
    replace,
    enrich,
}: ActionsDropdownProps) {
    const isContentView = activeView === ViewMode.CONTENT;
    const isOwnFleetingNote = isFleeting && isAuthor;
    const view = isContentView
        ? richEditor
            ? RICH_EDITOR
            : SOURCE_EDITOR
        : activeView;
    const changeView = (value: string) => {
        if (value === RICH_EDITOR || value === SOURCE_EDITOR) {
            setRichEditor(value === RICH_EDITOR);
        } else {
            setActiveView(value as ViewMode);
        }
    };
    return (
        <PageActionsMenu>
            <DropdownMenuGroup>
                <DropdownMenuLabel>View</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={view} onValueChange={changeView}>
                    {/* Radio items stay open on click unless told to close. */}
                    <DropdownMenuRadioItem
                        value={RICH_EDITOR}
                        closeOnClick
                        data-testid='rich-editor-menu-item'
                    >
                        <FileTextIcon weight='bold' />
                        Rich Editor
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem
                        value={SOURCE_EDITOR}
                        closeOnClick
                        data-testid='markdown-editor-menu-item'
                    >
                        <CodeIcon weight='bold' />
                        Source Editor
                    </DropdownMenuRadioItem>
                    {!isFleeting && (
                        <DropdownMenuRadioItem
                            value={ViewMode.GRAPH}
                            closeOnClick
                            data-testid='graph-view-menu-item'
                        >
                            <GraphIcon width='16' height='16' />
                            Graph
                        </DropdownMenuRadioItem>
                    )}
                    <DropdownMenuRadioItem
                        value={ViewMode.HISTORY}
                        closeOnClick
                        data-testid='history-view-menu-item'
                    >
                        <ClockCounterClockwiseIcon weight='bold' />
                        History
                    </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            {/* Every tool but Enrich works on the editor; Enrich is off in the graph. */}
            {activeView !== ViewMode.GRAPH && (
                <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                        <DropdownMenuLabel>Tools</DropdownMenuLabel>
                        {isContentView && (
                            <DropdownMenuItem
                                onClick={find}
                                data-testid='find-menu-item'
                            >
                                <MagnifyingGlassIcon weight='bold' />
                                <span className='flex-1'>Find</span>
                                {/* Keeps the shortcut apart from the label when this row is the widest. */}
                                <DropdownMenuShortcut className='pl-4'>
                                    <KbdGroup>
                                        <Kbd>Ctrl</Kbd>
                                        <Kbd>F</Kbd>
                                    </KbdGroup>
                                </DropdownMenuShortcut>
                            </DropdownMenuItem>
                        )}
                        {isContentView && enableEditing && (
                            <DropdownMenuItem
                                onClick={replace}
                                data-testid='replace-menu-item'
                            >
                                <ArrowsLeftRightIcon weight='bold' />
                                <span className='flex-1'>Replace...</span>
                                <DropdownMenuShortcut className='pl-4'>
                                    <KbdGroup>
                                        <Kbd>Ctrl</Kbd>
                                        <Kbd>H</Kbd>
                                    </KbdGroup>
                                </DropdownMenuShortcut>
                            </DropdownMenuItem>
                        )}
                        {isContentView && isLspLoaded && enableEditing && (
                            <>
                                <DropdownMenuItem
                                    onClick={() => smartLink(false)}
                                    data-testid='auto-link-menu-item'
                                >
                                    <LightbulbIcon weight='bold' />
                                    <span className='flex-1'>Auto Link</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    onClick={() => smartLink(true)}
                                    data-testid='add-timestamps-menu-item'
                                >
                                    <LightbulbIcon weight='bold' />
                                    <span className='flex-1'>Add Timestamps</span>
                                </DropdownMenuItem>
                            </>
                        )}
                        {isContentView && isAdmin && !isFleeting && (
                            <DropdownMenuItem
                                onClick={relink}
                                data-testid='relink-note-menu-item'
                            >
                                <ArrowClockwiseIcon weight='bold' />
                                <span className='flex-1'>Relink</span>
                            </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                            onClick={enrich}
                            data-testid='enrich-data-menu-item'
                        >
                            <SparkleIcon weight='bold' />
                            <span className='flex-1'>Enrich</span>
                        </DropdownMenuItem>
                    </DropdownMenuGroup>
                </>
            )}
            {(isOwnFleetingNote || canUnpublish || activeView !== ViewMode.GRAPH) && (
                <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                        <DropdownMenuLabel>Note</DropdownMenuLabel>
                        {isOwnFleetingNote && (
                            <>
                                <DropdownMenuItem
                                    onClick={share}
                                    data-testid='share-note-menu-item'
                                >
                                    <ShareNetworkIcon weight='bold' />
                                    <span className='flex-1'>Share</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    onClick={publish}
                                    data-testid='publish-menu-item'
                                >
                                    <PaperPlaneTiltIcon weight='bold' />
                                    <span className='flex-1'>Publish</span>
                                    {isSaving && <Spinner />}
                                </DropdownMenuItem>
                            </>
                        )}
                        {canUnpublish && (
                            <DropdownMenuItem
                                onClick={confirmUnpublish}
                                data-testid='unpublish-menu-item'
                            >
                                <EyeSlashIcon weight='bold' />
                                <span className='flex-1'>Unpublish</span>
                            </DropdownMenuItem>
                        )}
                        {activeView !== ViewMode.GRAPH && (
                            <DropdownMenuItem
                                onClick={exportReport}
                                data-testid='export-menu-item'
                            >
                                <ExportIcon weight='bold' />
                                <span className='flex-1'>Export</span>
                            </DropdownMenuItem>
                        )}
                    </DropdownMenuGroup>
                </>
            )}
            {isWritable && (!isFleeting || isAuthor || isAdmin) && (
                <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        onClick={confirmDelete}
                        variant='destructive'
                        data-testid='delete-note-menu-item'
                    >
                        <TrashIcon weight='bold' />
                        <span className='flex-1'>Delete</span>
                    </DropdownMenuItem>
                </>
            )}
        </PageActionsMenu>
    );
}
