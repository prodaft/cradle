import { TooltipHint } from '@/components/custom/tooltip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/components/ui/input-group';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
    closeSearchPanel,
    findNext,
    findPrevious,
    replaceAll,
    replaceNext,
    SearchQuery,
    selectMatches,
    setSearchQuery,
} from '@codemirror/search';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { XIcon } from '@phosphor-icons/react';
import { Search } from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
    VscArrowDown,
    VscArrowUp,
    VscChevronDown,
    VscChevronRight,
    VscListSelection,
    VscRegex,
    VscReplace,
    VscReplaceAll,
    VscTextSize,
    VscWholeWord,
} from 'react-icons/vsc';

interface FindReplaceProps {
    view: EditorView;
    query: SearchQuery;
    canReplace: boolean;
    replaceOpen: boolean;
    onReplaceOpenChange: (open: boolean) => void;
}

/**
 * The editor's search panel (see `search({ createPanel })` in the rich editor):
 * CodeMirror keeps the query, highlights the matches and runs the commands.
 */
export default function FindReplace({
    view,
    query,
    canReplace,
    replaceOpen,
    onReplaceOpenChange,
}: FindReplaceProps) {
    const findInputRef = useRef<HTMLInputElement>(null);
    const replaceInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        findInputRef.current?.focus();
        findInputRef.current?.select();
    }, []);

    const setQuery = (change: Partial<ConstructorParameters<typeof SearchQuery>[0]>) =>
        view.dispatch({
            effects: setSearchQuery.of(
                new SearchQuery({
                    search: query.search,
                    caseSensitive: query.caseSensitive,
                    literal: query.literal,
                    regexp: query.regexp,
                    replace: query.replace,
                    wholeWord: query.wholeWord,
                    ...change,
                }),
            ),
        });

    const close = () => closeSearchPanel(view);

    const onKeyDown = (e: React.KeyboardEvent) => {
        const input = findInputRef.current;
        if (
            runScopeHandlers(view, e.nativeEvent, 'search-panel') ||
            runScopeHandlers(view, e.nativeEvent, 'note')
        ) {
            e.preventDefault();
        } else if (e.key === 'Enter' && input && e.target === input) {
            e.preventDefault();
            const { selectionStart, selectionEnd } = input;
            (e.shiftKey ? findPrevious : findNext)(view);
            input.setSelectionRange(selectionStart, selectionEnd);
        } else if (e.key === 'Enter' && e.target === replaceInputRef.current) {
            e.preventDefault();
            replaceNext(view);
        }
    };

    return (
        <div
            className='absolute top-2 right-4 z-50 w-[28rem] bg-card text-card-foreground border border-border shadow-lg rounded-md p-2 text-sm'
            onKeyDown={onKeyDown}
        >
            <div className='flex flex-col gap-2'>
                <div className='flex gap-1 items-start'>
                    {/* Toggle Button - h-auto so self-stretch can span the visible rows */}
                    {canReplace && (
                        <TooltipHint
                            label={replaceOpen ? 'Hide replace' : 'Show replace'}
                        >
                            <Button
                                variant='ghost'
                                size='icon-sm'
                                className='h-auto w-6 self-stretch text-foreground hover:bg-secondary hover:text-foreground'
                                onClick={() => onReplaceOpenChange(!replaceOpen)}
                                aria-label={
                                    replaceOpen ? 'Hide replace' : 'Show replace'
                                }
                            >
                                {replaceOpen ? (
                                    <VscChevronDown className='text-sm' />
                                ) : (
                                    <VscChevronRight className='text-sm' />
                                )}
                            </Button>
                        </TooltipHint>
                    )}

                    {/* Fields Container */}
                    <div className='flex flex-col gap-2 flex-1 min-w-0'>
                        {/* Find Input */}
                        <div className='flex flex-col gap-1'>
                            <div className='flex items-center gap-1 min-w-0'>
                                <InputGroup className='flex-1 bg-muted'>
                                    <InputGroupAddon
                                        align='inline-start'
                                        className='pr-0'
                                    >
                                        <Search
                                            className='size-4 shrink-0 text-muted-foreground'
                                            aria-hidden
                                        />
                                    </InputGroupAddon>
                                    <InputGroupInput
                                        ref={findInputRef}
                                        type='text'
                                        value={query.search}
                                        onChange={(e) =>
                                            setQuery({ search: e.target.value })
                                        }
                                        placeholder='Find'
                                        className='min-w-0 px-2 py-1.5'
                                        main-field='true'
                                    />
                                    <InputGroupAddon align='inline-end'>
                                        <ToggleGroup
                                            multiple
                                            spacing={0}
                                            value={[
                                                ...(query.caseSensitive
                                                    ? ['case']
                                                    : []),
                                                ...(query.wholeWord ? ['word'] : []),
                                                ...(query.regexp ? ['regex'] : []),
                                            ]}
                                            onValueChange={(values) =>
                                                setQuery({
                                                    caseSensitive:
                                                        values.includes('case'),
                                                    wholeWord: values.includes('word'),
                                                    regexp: values.includes('regex'),
                                                })
                                            }
                                            size='sm'
                                            className='h-auto p-0'
                                        >
                                            <TooltipHint label='Match case'>
                                                <ToggleGroupItem
                                                    value='case'
                                                    aria-label='Match case'
                                                    className='size-6 rounded-[calc(var(--radius)-5px)] p-0 text-muted-foreground hover:bg-background hover:text-foreground data-pressed:bg-background data-pressed:text-foreground'
                                                >
                                                    <VscTextSize className='text-xs' />
                                                </ToggleGroupItem>
                                            </TooltipHint>
                                            <TooltipHint label='Match whole word'>
                                                <ToggleGroupItem
                                                    value='word'
                                                    aria-label='Match whole word'
                                                    className='size-6 rounded-[calc(var(--radius)-5px)] p-0 text-muted-foreground hover:bg-background hover:text-foreground data-pressed:bg-background data-pressed:text-foreground'
                                                >
                                                    <VscWholeWord className='text-xs' />
                                                </ToggleGroupItem>
                                            </TooltipHint>
                                            <TooltipHint label='Use regular expression'>
                                                <ToggleGroupItem
                                                    value='regex'
                                                    aria-label='Use regular expression'
                                                    className='size-6 rounded-[calc(var(--radius)-5px)] p-0 text-muted-foreground hover:bg-background hover:text-foreground data-pressed:bg-background data-pressed:text-foreground'
                                                >
                                                    <VscRegex className='text-xs' />
                                                </ToggleGroupItem>
                                            </TooltipHint>
                                        </ToggleGroup>
                                    </InputGroupAddon>
                                </InputGroup>
                                <div className='flex gap-0.5 flex-shrink-0'>
                                    <TooltipHint
                                        label='Previous match'
                                        shortcut='Shift+Enter'
                                    >
                                        <Button
                                            variant='ghost'
                                            size='icon'
                                            onClick={() => findPrevious(view)}
                                            className='text-foreground hover:bg-secondary hover:text-foreground'
                                            aria-label='Previous match'
                                        >
                                            <VscArrowUp className='text-lg' />
                                        </Button>
                                    </TooltipHint>
                                    <TooltipHint label='Next match' shortcut='Enter'>
                                        <Button
                                            variant='ghost'
                                            size='icon'
                                            onClick={() => findNext(view)}
                                            className='text-foreground hover:bg-secondary hover:text-foreground'
                                            aria-label='Next match'
                                        >
                                            <VscArrowDown className='text-lg' />
                                        </Button>
                                    </TooltipHint>
                                    <TooltipHint label='Select all matches'>
                                        <Button
                                            variant='ghost'
                                            size='icon'
                                            onClick={() => selectMatches(view)}
                                            className='text-foreground hover:bg-secondary hover:text-foreground'
                                            aria-label='Select all matches'
                                        >
                                            <VscListSelection className='text-lg' />
                                        </Button>
                                    </TooltipHint>
                                    <TooltipHint label='Close' shortcut='Esc'>
                                        <Button
                                            variant='ghost'
                                            size='icon'
                                            onClick={close}
                                            className='text-muted-foreground hover:bg-secondary hover:text-foreground'
                                            aria-label='Close'
                                        >
                                            <XIcon weight='bold' />
                                        </Button>
                                    </TooltipHint>
                                </div>
                            </div>
                        </div>

                        {/* Replace Input */}
                        {canReplace && replaceOpen && (
                            <div className='flex flex-col gap-1'>
                                <div className='flex items-center gap-1 min-w-0'>
                                    <Input
                                        ref={replaceInputRef}
                                        type='text'
                                        value={query.replace}
                                        onChange={(e) =>
                                            setQuery({ replace: e.target.value })
                                        }
                                        placeholder='Replace'
                                        className='flex-1 bg-muted px-2 py-1.5'
                                    />
                                    <div className='flex gap-0.5 flex-shrink-0'>
                                        <TooltipHint label='Replace' shortcut='Enter'>
                                            <Button
                                                variant='ghost'
                                                size='icon'
                                                onClick={() => replaceNext(view)}
                                                disabled={!query.valid}
                                                className='text-primary hover:bg-secondary hover:text-primary'
                                                aria-label='Replace'
                                            >
                                                <VscReplace className='text-lg' />
                                            </Button>
                                        </TooltipHint>
                                        <TooltipHint label='Replace all'>
                                            <Button
                                                variant='ghost'
                                                size='icon'
                                                onClick={() => replaceAll(view)}
                                                disabled={!query.valid}
                                                className='text-primary hover:bg-secondary hover:text-primary'
                                                aria-label='Replace all'
                                            >
                                                <VscReplaceAll className='text-lg' />
                                            </Button>
                                        </TooltipHint>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
