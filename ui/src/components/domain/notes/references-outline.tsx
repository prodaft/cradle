import { Button } from '@/components/ui/button';
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { parseQueryError } from '@/lib/api';
import { createDashboardLink, SubtypeHierarchy } from '@/lib/dashboard';
import { LinkSimpleIcon } from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { Link } from '@tanstack/react-router';
import { ChevronRightIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';

interface ReferencesOutlineProps {
    noteId: string;
    /** Subtype paths of the entries the note references, e.g. `ip` or `actor/apt`. */
    entryClasses: string[];
}

function SubtypeNode({
    label,
    isLoading = false,
    onOpenChange,
    children,
}: {
    label: string;
    /** Shows a spinner at the right edge of the row. */
    isLoading?: boolean;
    onOpenChange?: (open: boolean) => void;
    children: ReactNode;
}) {
    return (
        <Collapsible onOpenChange={onOpenChange}>
            <CollapsibleTrigger
                render={
                    <Button
                        variant='ghost'
                        size='sm'
                        className='group w-full justify-start pl-1.5'
                    />
                }
            >
                <ChevronRightIcon className='text-muted-foreground transition-transform group-data-panel-open:rotate-90' />
                <span className='truncate'>{label}</span>
                {isLoading && <Spinner className='ml-auto' />}
            </CollapsibleTrigger>
            <CollapsibleContent className='mt-1 ml-5 flex flex-col gap-1'>
                {children}
            </CollapsibleContent>
        </Collapsible>
    );
}

/** A subtype's entries, fetched page by page once the node is first opened. */
function SubtypeEntries({
    noteId,
    label,
    subtype,
}: {
    noteId: string;
    label: string;
    subtype: string;
}) {
    const [hasOpened, setHasOpened] = useState(false);

    const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading, error } =
        $api.useInfiniteQuery(
            'get',
            '/query/',
            { params: { query: { subtype: [subtype], referenced_in: noteId } } },
            {
                pageParamName: 'page',
                initialPageParam: 1,
                getNextPageParam: (lastPage) =>
                    lastPage.page < lastPage.total_pages
                        ? lastPage.page + 1
                        : undefined,
                enabled: hasOpened,
            },
        );

    const entries = data?.pages.flatMap((page) => page.results) ?? [];

    return (
        <SubtypeNode
            label={label}
            isLoading={isLoading}
            onOpenChange={(open) => {
                if (open) setHasOpened(true);
            }}
        >
            {entries.map((entry) => (
                <Button
                    key={`${entry.subtype}:${entry.name}`}
                    variant='ghost'
                    size='sm'
                    className='w-full justify-start'
                    title={entry.name}
                    nativeButton={false}
                    render={<Link to={createDashboardLink(entry) as any} />}
                >
                    <span className='truncate'>{entry.name}</span>
                </Button>
            ))}
            {error && (
                <p className='px-2.5 py-1 text-xs text-destructive'>
                    Couldn't load references: {parseQueryError(error).detail}
                </p>
            )}
            {!isLoading && !error && data && entries.length === 0 && (
                <p className='px-2.5 py-1 text-xs text-muted-foreground'>
                    No references.
                </p>
            )}
            {hasNextPage && (
                <Button
                    variant='ghost'
                    size='sm'
                    className='w-full justify-start text-muted-foreground'
                    disabled={isFetchingNextPage}
                    onClick={() => void fetchNextPage()}
                >
                    Load more…
                    {isFetchingNextPage && <Spinner className='ml-auto' />}
                </Button>
            )}
        </SubtypeNode>
    );
}

/** Entries the note references, grouped by subtype, for the editor sidebar. */
export default function ReferencesOutline({
    noteId,
    entryClasses,
}: ReferencesOutlineProps) {
    const tree = useMemo(
        () =>
            new SubtypeHierarchy(entryClasses).convert<ReactNode>(
                (value, children) => (
                    <SubtypeNode key={value} label={value}>
                        {children}
                    </SubtypeNode>
                ),
                (value, path) => (
                    <SubtypeEntries
                        key={`${path}${value}`}
                        noteId={noteId}
                        label={value}
                        subtype={`${path}${value}`}
                    />
                ),
            ),
        [entryClasses, noteId],
    );

    if (entryClasses.length === 0) {
        return (
            <Empty className='h-full gap-3 p-4'>
                <EmptyHeader>
                    <EmptyMedia variant='icon'>
                        <LinkSimpleIcon />
                    </EmptyMedia>
                    <EmptyTitle>No references</EmptyTitle>
                    <EmptyDescription>
                        Entries linked in the note will appear here.
                    </EmptyDescription>
                </EmptyHeader>
            </Empty>
        );
    }

    return <div className='flex flex-col gap-1 p-3'>{tree}</div>;
}
