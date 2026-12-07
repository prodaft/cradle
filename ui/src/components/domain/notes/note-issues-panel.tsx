import { TooltipHint } from '@/components/custom/tooltip';
import { Button } from '@/components/ui/button';
import {
    type NoteIssueRow,
    noteIssueFixes,
    parseNoteLink,
} from '@/lib/editor/note-issues';
import { CaretDownIcon, CaretUpIcon, XIcon } from '@phosphor-icons/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

type IssueCode = NoteIssueRow['issue']['code'];

const CODE_LABEL: Record<IssueCode, string> = {
    unknown_class: 'Unknown class',
    missing_entry: 'Missing entry',
    invalid_value: 'Invalid value',
    not_allowed: 'Not allowed',
};
// Filters keep this order while issues come and go.
const CODES = Object.keys(CODE_LABEL) as IssueCode[];

function Mono({ children }: { children: ReactNode }) {
    return <span className='font-mono'>{children}</span>;
}

function problemText({ code, key, value }: NoteIssueRow['issue']): ReactNode {
    switch (code) {
        case 'unknown_class':
            return (
                <>
                    <Mono>{key}</Mono> isn't an entry class.
                </>
            );
        case 'missing_entry':
            return (
                <>
                    No <Mono>{key}</Mono> named <Mono>{value}</Mono>.
                </>
            );
        case 'invalid_value':
            return (
                <>
                    Doesn't match the <Mono>{key}</Mono> format.
                </>
            );
        case 'not_allowed':
            return (
                <>
                    Notes can't link to <Mono>{key}</Mono>.
                </>
            );
    }
}

// The link as written, with the part the issue is about (its class or its value) marked.
function LinkText({ row }: { row: NoteIssueRow }) {
    const link = parseNoteLink(row.text);
    if (!link) return row.text;
    const [from, to] =
        row.issue.code === 'unknown_class' || row.issue.code === 'not_allowed'
            ? link.key
            : link.value;
    return (
        <>
            {row.text.slice(0, from)}
            <span className='text-destructive'>{row.text.slice(from, to)}</span>
            {row.text.slice(to)}
        </>
    );
}

interface NoteIssuesPanelProps {
    id: string;
    rows: NoteIssueRow[];
    /** Entry classes a mistyped class is matched against. */
    entryClassSubtypes: readonly string[];
    /** Moves the editor to a link; with `focus`, keyboard focus goes there too. */
    onSelect: (pos: number, focus: boolean) => void;
    /** Replaces a row's link with `text`; leave it out while the note can't be edited. */
    onReplace?: (row: NoteIssueRow, text: string) => void;
    onClose: () => void;
}

// An invalid note is saved but not processed: the panel lists its problem links under the
// editor, each jumping to where it is, with the text fixes that resolve it.
export function NoteIssuesPanel({
    id,
    rows,
    entryClassSubtypes,
    onSelect,
    onReplace,
    onClose,
}: NoteIssuesPanelProps) {
    const [filter, setFilter] = useState<IssueCode | null>(null);
    const [activeKey, setActiveKey] = useState<string | null>(null);
    const listRef = useRef<HTMLDivElement>(null);

    const items = rows.map((row, i) => ({
        row,
        key: `${row.issue.key}:${row.issue.value}:${row.from ?? i}`,
    }));
    const codeCounts = new Map<IssueCode, number>();
    for (const code of CODES) {
        const count = items.filter((item) => item.row.issue.code === code).length;
        if (count > 0) codeCounts.set(code, count);
    }
    const canFix = onReplace !== undefined;
    // Once a filter's issues are all fixed it's dropped, so a later one of that kind doesn't
    // bring it back.
    if (filter !== null && !codeCounts.has(filter)) setFilter(null);
    const visible = filter
        ? items.filter((item) => item.row.issue.code === filter)
        : items;

    useEffect(() => {
        listRef.current
            ?.querySelector('[data-active]')
            ?.scrollIntoView({ block: 'nearest' });
    }, [activeKey]);

    const select = (item: (typeof items)[number], focus: boolean) => {
        if (item.row.from === null) return;
        setActiveKey(item.key);
        onSelect(item.row.from, focus);
    };
    const step = (by: 1 | -1) => {
        const targets = visible.filter((item) => item.row.from !== null);
        if (targets.length === 0) return;
        const at = targets.findIndex((item) => item.key === activeKey);
        const next =
            at === -1
                ? by === 1
                    ? 0
                    : targets.length - 1
                : (at + by + targets.length) % targets.length;
        const target = targets[next];
        // Focus stays on the button, so it can be pressed again.
        if (target) select(target, false);
    };

    return (
        <section
            id={id}
            aria-label='Note issues'
            className='flex max-h-[45%] flex-none flex-col border-t border-border bg-muted/30 text-xs'
        >
            <div className='flex h-9 flex-none items-center gap-1 pl-3 pr-2'>
                <span className='mr-2 font-semibold'>Issues</span>
                {codeCounts.size > 1 && (
                    <div className='flex min-w-0 items-center gap-1 overflow-x-auto'>
                        {[null, ...codeCounts.keys()].map((code) => (
                            <Button
                                key={code ?? 'all'}
                                variant='ghost'
                                size='xs'
                                aria-pressed={filter === code}
                                onClick={() => setFilter(code)}
                                className='text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground'
                            >
                                {code ? CODE_LABEL[code] : 'All'}
                                <span className='font-mono'>
                                    {code ? codeCounts.get(code) : items.length}
                                </span>
                            </Button>
                        ))}
                    </div>
                )}
                <div className='ml-auto flex flex-none items-center'>
                    <TooltipHint label='Previous issue'>
                        <Button
                            variant='ghost'
                            size='icon-xs'
                            aria-label='Previous issue'
                            onClick={() => step(-1)}
                        >
                            <CaretUpIcon weight='bold' />
                        </Button>
                    </TooltipHint>
                    <TooltipHint label='Next issue'>
                        <Button
                            variant='ghost'
                            size='icon-xs'
                            aria-label='Next issue'
                            onClick={() => step(1)}
                        >
                            <CaretDownIcon weight='bold' />
                        </Button>
                    </TooltipHint>
                    <TooltipHint label='Close'>
                        <Button
                            variant='ghost'
                            size='icon-xs'
                            aria-label='Close issues'
                            onClick={onClose}
                        >
                            <XIcon weight='bold' />
                        </Button>
                    </TooltipHint>
                </div>
            </div>
            <div ref={listRef} className='max-h-60 overflow-y-auto'>
                <table className='w-full table-fixed border-collapse'>
                    <colgroup>
                        <col className='w-14' />
                        <col className='w-[30%]' />
                        <col />
                        {canFix && <col className='w-44' />}
                    </colgroup>
                    <thead className='sticky top-0 bg-background text-muted-foreground'>
                        <tr className='h-7 [&>th]:px-3 [&>th]:text-left [&>th]:font-medium'>
                            <th scope='col'>Line</th>
                            <th scope='col'>Link</th>
                            <th scope='col'>Problem</th>
                            {canFix && (
                                <th scope='col' className='text-right!'>
                                    Fix
                                </th>
                            )}
                        </tr>
                    </thead>
                    <tbody>
                        {visible.map((item) => {
                            const { row, key } = item;
                            const found = row.from !== null;
                            const active = found && key === activeKey;
                            return (
                                <tr
                                    key={key}
                                    data-active={active || undefined}
                                    onClick={
                                        found ? () => select(item, true) : undefined
                                    }
                                    className={`h-8 border-t border-border/60 [&>td]:px-3 ${
                                        found
                                            ? 'cursor-pointer hover:bg-muted/50'
                                            : 'text-muted-foreground'
                                    } ${active ? 'bg-muted shadow-[inset_2px_0_0_var(--primary)]' : ''}`}
                                >
                                    <td className='font-mono text-muted-foreground'>
                                        {row.line ?? '—'}
                                    </td>
                                    <td className='truncate font-mono text-muted-foreground'>
                                        {found ? (
                                            // Its clicks, keyboard ones too, reach the row's handler.
                                            <button
                                                type='button'
                                                className='max-w-full truncate text-left cursor-pointer'
                                                aria-label={`Go to line ${row.line}: ${row.text}`}
                                            >
                                                <LinkText row={row} />
                                            </button>
                                        ) : (
                                            <LinkText row={row} />
                                        )}
                                    </td>
                                    <td className='py-1.5'>
                                        {problemText(row.issue)}
                                        {!found && (
                                            <span className='text-muted-foreground'>
                                                {' '}
                                                Not in the text now.
                                            </span>
                                        )}
                                    </td>
                                    {canFix && (
                                        <td>
                                            <div className='flex justify-end gap-1'>
                                                {noteIssueFixes(
                                                    row,
                                                    entryClassSubtypes,
                                                ).map((fix) => (
                                                    <Button
                                                        key={fix.label}
                                                        variant={
                                                            fix.suggested
                                                                ? 'default'
                                                                : 'outline'
                                                        }
                                                        size='xs'
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            onReplace?.(row, fix.text);
                                                        }}
                                                    >
                                                        {fix.label}
                                                    </Button>
                                                ))}
                                            </div>
                                        </td>
                                    )}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
