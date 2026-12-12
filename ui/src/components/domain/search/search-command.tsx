import { SelectContent } from '@/components/custom/select';
import { Button } from '@/components/ui/button';
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandShortcut,
} from '@/components/ui/command';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useNdjsonQuery } from '@/hooks/query';
import { parseQueryError } from '@/lib/api';
import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import React, {
    KeyboardEvent,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import SearchFilterSection from './search-filter';

type EntryResult = components['schemas']['EntryResponse'];

/**
 * SearchDialog component props
 */
interface SearchDialogProps {
    /** Whether the dialog is open */
    isOpen: boolean;
    /** Function to close the dialog */
    onClose: () => void;
}

interface AppliedSearch {
    term: string;
    subtypes: string[];
    page: number;
    pageSize: number;
}

/**
 * Dialog to search for entries
 *
 * Features:
 * - Full-screen overlay with search functionality
 * - Filters by entry class
 * - Shows paginated search results
 * - Supports Enter to search
 * - Advanced search that bypasses filters
 */
export default function SearchDialog({
    isOpen,
    onClose,
}: SearchDialogProps): React.JSX.Element {
    const [draft, setDraft] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const [selectedSubtypes, setSelectedSubtypes] = useState<string[]>([]);
    const [isReady, setIsReady] = useState(false);
    const [appliedSearch, setAppliedSearch] = useState<AppliedSearch>({
        term: '',
        subtypes: [],
        page: 1,
        pageSize: 10,
    });

    const router = useRouter();

    const { data: entryClasses = [] } = useNdjsonQuery({
        path: '/entry-classes/stream/',
        enabled: isOpen,
        staleTime: 5 * 60_000,
    });

    const subtypes = useMemo(
        () => [...new Set(entryClasses.map((c) => c.subtype))],
        [entryClasses],
    );

    const colors = useMemo(() => {
        const map = new Map<string, string>();
        entryClasses.forEach((ec) => {
            if (ec.color) {
                map.set(ec.subtype, ec.color);
                const parts = ec.subtype.split('/');
                const leaf = parts.at(-1);
                if (parts.length > 1 && leaf) {
                    map.set(leaf, ec.color);
                }
            }
        });
        return map;
    }, [entryClasses]);

    const {
        data: searchResults,
        error: searchError,
        isFetching,
        isFetched,
        refetch: refetchSearch,
    } = useQuery({
        queryKey: ['search', appliedSearch] as const,
        queryFn: async () => {
            const trimmed = appliedSearch.term.trim();
            if (appliedSearch.subtypes.length === 0) {
                const { data, error, response } = await fetchClient.GET(
                    '/query/advanced/',
                    {
                        params: {
                            query: {
                                page: appliedSearch.page,
                                page_size: appliedSearch.pageSize,
                                ...(trimmed ? { query: [trimmed] } : {}),
                                wildcard: true,
                            },
                        },
                    },
                );
                if (error) throw { response, error };
                return data;
            }
            const listQuery = {
                page: appliedSearch.page,
                page_size: appliedSearch.pageSize,
                ...(trimmed ? { name: [trimmed] } : {}),
                ...(appliedSearch.subtypes.length > 0
                    ? { subtype: appliedSearch.subtypes }
                    : {}),
            };
            const { data, error, response } = await fetchClient.GET('/query/', {
                params: { query: listQuery },
            });
            if (error) throw { response, error };
            return data;
        },
        enabled: isOpen && isReady,
    });

    const rows = searchResults?.results ?? [];
    const totalPages = Math.max(1, searchResults?.total_pages ?? 1);
    const { page, pageSize } = appliedSearch;

    const isDraftApplied =
        draft === appliedSearch.term &&
        selectedSubtypes.join('\n') === appliedSearch.subtypes.join('\n');
    const enterOpens = isDraftApplied && rows.length > 0 && !isFetching;
    const showSearchError = !isFetching && rows.length === 0 && !!searchError;

    const applyOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
        const composing = event.nativeEvent.isComposing || event.keyCode === 229;
        if (event.key !== 'Enter' || composing || enterOpens) return;
        event.preventDefault();
        if (isDraftApplied && searchError) {
            void refetchSearch();
            return;
        }
        setAppliedSearch((prev) => ({
            ...prev,
            term: draft,
            subtypes: selectedSubtypes,
            page: 1,
        }));
    };

    const openEntry = useCallback(
        (item: EntryResult) => {
            onClose();
            router.navigate({
                to: '/dashboards/$subtype/$name',
                params: {
                    subtype: item.subtype,
                    name: item.name,
                },
            });
        },
        [onClose, router],
    );

    const goToPage = (p: number) => setAppliedSearch((prev) => ({ ...prev, page: p }));

    const changePageSize = (size: number) =>
        setAppliedSearch((prev) => ({ ...prev, pageSize: size, page: 1 }));

    useEffect(() => {
        if (isOpen) {
            setDraft('');
            setSelectedSubtypes([]);
            setAppliedSearch((prev) => ({
                term: '',
                subtypes: [],
                page: 1,
                pageSize: prev.pageSize,
            }));
            setIsReady(true);
            requestAnimationFrame(() => inputRef.current?.focus());
        } else {
            setIsReady(false);
        }
    }, [isOpen]);

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <DialogContent
                className='top-[10vh] translate-y-0 sm:max-w-2xl grid-rows-[minmax(0,1fr)] p-0 gap-0 max-h-[85vh] overflow-hidden'
                showCloseButton={false}
            >
                <DialogTitle className='sr-only'>Search entries</DialogTitle>
                <DialogDescription className='sr-only'>
                    Search entries by name and filter by entry class. Press Enter to
                    search, Enter again to open the highlighted result, Esc to close.
                </DialogDescription>
                <Command shouldFilter={false}>
                    <CommandInput
                        ref={inputRef}
                        placeholder='Search entries...'
                        value={draft}
                        onValueChange={setDraft}
                        onKeyDown={applyOnEnter}
                    />

                    <SearchFilterSection
                        subtypes={subtypes}
                        selectedSubtypes={selectedSubtypes}
                        setSelectedSubtypes={setSelectedSubtypes}
                        colors={colors}
                    />

                    <ScrollArea className='min-h-0 flex-1'>
                        <CommandList className='max-h-none'>
                            {isFetching ? (
                                <div className='flex items-center justify-center py-6'>
                                    <Spinner />
                                </div>
                            ) : rows.length > 0 ? (
                                <CommandGroup>
                                    {rows.map((item) => {
                                        const color = colors.get(item.subtype);
                                        return (
                                            <CommandItem
                                                key={`${item.subtype}:${item.id ?? item.name}`}
                                                value={`${item.subtype}:${item.id ?? item.name}`}
                                                onSelect={() => openEntry(item)}
                                            >
                                                {color && (
                                                    <span
                                                        className='size-2 rounded-full shrink-0'
                                                        style={{
                                                            backgroundColor: color,
                                                        }}
                                                    />
                                                )}
                                                {item.name}
                                                {item.subtype && (
                                                    <CommandShortcut>
                                                        {item.subtype}
                                                    </CommandShortcut>
                                                )}
                                            </CommandItem>
                                        );
                                    })}
                                </CommandGroup>
                            ) : isFetched && !showSearchError ? (
                                <CommandEmpty>No results found.</CommandEmpty>
                            ) : null}
                        </CommandList>
                        {showSearchError && (
                            <div
                                role='alert'
                                className='py-6 text-center text-xs text-destructive'
                            >
                                {parseQueryError(searchError).detail}
                            </div>
                        )}
                    </ScrollArea>

                    <div className='bg-border -mx-1 h-px shrink-0' role='separator' />
                    <div className='flex shrink-0 items-center justify-between px-3 py-1.5 text-xs text-muted-foreground'>
                        <div className='flex items-center gap-3'>
                            <span>
                                <Kbd>↵</Kbd> {enterOpens ? 'open' : 'search'}
                            </span>
                            <span>
                                <Kbd>esc</Kbd> close
                            </span>
                        </div>
                        {rows.length > 0 && (
                            <div className='flex items-center gap-1'>
                                <Select
                                    value={`${pageSize}`}
                                    onValueChange={(v) => {
                                        if (v !== null) changePageSize(Number(v));
                                    }}
                                >
                                    <SelectTrigger className='h-4 w-auto gap-0.5 border-0 px-1 text-[0.625rem] shadow-none focus:ring-0 dark:bg-transparent dark:hover:bg-transparent'>
                                        <SelectValue>
                                            {(v: string | null) => `${v} / page`}
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent side='top' align='end'>
                                        {[10, 20, 30, 40, 50].map((size) => (
                                            <SelectItem key={size} value={`${size}`}>
                                                {size} / page
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                {totalPages > 1 && (
                                    <div className='flex items-center'>
                                        <Button
                                            variant='ghost'
                                            size='icon-xs'
                                            className='size-4'
                                            aria-label='First page'
                                            disabled={page <= 1}
                                            onClick={() => goToPage(1)}
                                        >
                                            <ChevronsLeft className='size-2.5' />
                                        </Button>
                                        <Button
                                            variant='ghost'
                                            size='icon-xs'
                                            className='size-4'
                                            aria-label='Previous page'
                                            disabled={page <= 1}
                                            onClick={() => goToPage(page - 1)}
                                        >
                                            <ChevronLeft className='size-2.5' />
                                        </Button>
                                        <span className='tabular-nums text-[0.625rem] px-0.5'>
                                            {page}/{totalPages}
                                        </span>
                                        <Button
                                            variant='ghost'
                                            size='icon-xs'
                                            className='size-4'
                                            aria-label='Next page'
                                            disabled={page >= totalPages}
                                            onClick={() => goToPage(page + 1)}
                                        >
                                            <ChevronRight className='size-2.5' />
                                        </Button>
                                        <Button
                                            variant='ghost'
                                            size='icon-xs'
                                            className='size-4'
                                            aria-label='Last page'
                                            disabled={page >= totalPages}
                                            onClick={() => goToPage(totalPages)}
                                        >
                                            <ChevronsRight className='size-2.5' />
                                        </Button>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </Command>
            </DialogContent>
        </Dialog>
    );
}
