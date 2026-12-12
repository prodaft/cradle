import * as React from 'react';

import {
    Combobox,
    ComboboxChip,
    ComboboxChips,
    ComboboxChipsInput,
    ComboboxContent,
    ComboboxEmpty,
    ComboboxInput,
    ComboboxItem,
    ComboboxList,
    ComboboxValue,
    useComboboxAnchor,
} from '@/components/ui/combobox';
import { Spinner } from '@/components/ui/spinner';
import { useAsRef } from '@/hooks/use-as-ref';
import { parseQueryError } from '@/lib/api';

export interface ComboboxOption {
    value: string;
    label: string;
}

type SearchFn = (query: string) => Promise<ComboboxOption[]>;

interface SharedProps {
    placeholder?: string;
    emptyText: string;
}

const SEARCH_DELAY_MS = 300;

// Options are recreated on every fetch and render, so compare them by value.
const optionProps = {
    itemToStringLabel: (option: ComboboxOption) => option.label,
    itemToStringValue: (option: ComboboxOption) => option.value,
    isItemEqualToValue: (a: ComboboxOption, b: ComboboxOption) => a.value === b.value,
};

// Runs `onSearch` while the popup is open. A failed search shows its error in place of
// the options, and results from a superseded query are dropped. Loading covers the
// debounce wait too, so the empty message never shows for a query that has not been
// searched yet.
function useOptionSearch(
    onSearch: SearchFn | undefined,
    searchOnOpen: boolean,
    open: boolean,
    query: string,
) {
    const onSearchRef = useAsRef(onSearch);
    const [settled, setSettled] = React.useState<{
        query: string;
        options: ComboboxOption[];
        error?: string;
    } | null>(null);
    const active = onSearch !== undefined && open && (query !== '' || searchOnOpen);

    React.useEffect(() => {
        if (!active) return;
        let cancelled = false;
        const timer = setTimeout(
            () => {
                (onSearchRef.current?.(query) ?? Promise.resolve([]))
                    .then(
                        (options) => ({ query, options }),
                        (error: unknown) => ({
                            query,
                            options: [],
                            error: parseQueryError(error).detail,
                        }),
                    )
                    .then((result) => {
                        if (!cancelled) setSettled(result);
                    });
            },
            query ? SEARCH_DELAY_MS : 0,
        );
        return () => {
            cancelled = true;
            clearTimeout(timer);
            setSettled((prev) => (prev?.error === undefined ? prev : null));
        };
    }, [active, query, onSearchRef]);

    return {
        items: active ? (settled?.options ?? []) : [],
        loading: active && settled?.query !== query,
        error: active ? settled?.error : undefined,
    };
}

function OptionsPopup({
    anchor,
    loading,
    error,
    emptyText,
}: {
    anchor?: React.RefObject<HTMLDivElement | null>;
    loading: boolean;
    error?: string;
    emptyText: string;
}) {
    return (
        <ComboboxContent anchor={anchor}>
            {loading ? (
                <div className='flex justify-center py-2'>
                    <Spinner />
                </div>
            ) : error ? (
                <ComboboxEmpty className='text-destructive'>
                    Search failed: {error}
                </ComboboxEmpty>
            ) : (
                <ComboboxEmpty>{emptyText}</ComboboxEmpty>
            )}
            <ComboboxList>
                {(option: ComboboxOption) => (
                    <ComboboxItem key={option.value} value={option}>
                        {option.label}
                    </ComboboxItem>
                )}
            </ComboboxList>
        </ComboboxContent>
    );
}

/** Pick any number of options, shown as removable chips. */
function MultiCombobox({
    value,
    onChange,
    options,
    onSearch,
    searchOnOpen = false,
    placeholder,
    emptyText,
    disabled,
    inputProps,
}: SharedProps & {
    value: ComboboxOption[];
    onChange: (value: ComboboxOption[]) => void;
    /** Options filtered locally by label as the user types. */
    options?: ComboboxOption[];
    /** Server-side search, used instead of `options`. Runs debounced as the user types. */
    onSearch?: SearchFn;
    /** With `onSearch`: also search for the empty query, so options show on open. */
    searchOnOpen?: boolean;
    disabled?: boolean;
    inputProps?: Omit<React.ComponentProps<typeof ComboboxChipsInput>, 'placeholder'>;
}) {
    const anchor = useComboboxAnchor();
    const [open, setOpen] = React.useState(false);
    const [query, setQuery] = React.useState('');
    const search = useOptionSearch(onSearch, searchOnOpen, open, query);

    return (
        <Combobox
            multiple
            items={onSearch ? search.items : options}
            filter={onSearch ? null : undefined}
            value={value}
            onValueChange={onChange}
            open={open}
            onOpenChange={setOpen}
            inputValue={query}
            onInputValueChange={setQuery}
            disabled={disabled}
            {...optionProps}
        >
            <ComboboxChips
                ref={anchor}
                className='has-disabled:cursor-not-allowed has-disabled:opacity-50'
            >
                <ComboboxValue>
                    {(selected: ComboboxOption[]) =>
                        selected.map((option) => (
                            <ComboboxChip key={option.value}>
                                {option.label}
                            </ComboboxChip>
                        ))
                    }
                </ComboboxValue>
                <ComboboxChipsInput
                    placeholder={value.length === 0 ? placeholder : undefined}
                    {...inputProps}
                />
            </ComboboxChips>
            <OptionsPopup
                anchor={anchor}
                loading={search.loading}
                error={search.error}
                // Nothing has been searched yet, so "nothing found" would be wrong.
                emptyText={
                    onSearch && !searchOnOpen && query === ''
                        ? 'Type to search'
                        : emptyText
                }
            />
        </Combobox>
    );
}

/**
 * Pick one option found by server-side search, which also runs on open. The input shows
 * the picked label and can be cleared.
 */
function SingleCombobox({
    value,
    onChange,
    onSearch,
    placeholder,
    emptyText,
}: SharedProps & {
    value: ComboboxOption | null;
    onChange: (value: ComboboxOption | null) => void;
    onSearch: SearchFn;
}) {
    const [open, setOpen] = React.useState(false);
    const [query, setQuery] = React.useState('');
    // After a pick the input holds the picked label, which is not a search.
    const searchQuery = value && query === value.label ? '' : query;
    const search = useOptionSearch(onSearch, true, open, searchQuery);

    return (
        <Combobox
            items={search.items}
            filter={null}
            value={value}
            onValueChange={onChange}
            open={open}
            onOpenChange={setOpen}
            inputValue={query}
            onInputValueChange={setQuery}
            {...optionProps}
        >
            <ComboboxInput
                className='w-full'
                placeholder={placeholder}
                showClear={value !== null}
            />
            <OptionsPopup
                loading={search.loading}
                error={search.error}
                emptyText={emptyText}
            />
        </Combobox>
    );
}

export { MultiCombobox, SingleCombobox };
