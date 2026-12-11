import { SearchInput } from '@/components/base/search-input/search-input';
import TableSkeleton from '@/components/base/table-skeleton/table-skeleton';
import {
    ActionBar,
    ActionBarClose,
    ActionBarGroup,
    ActionBarItem,
    ActionBarSelection,
    ActionBarSeparator,
} from '@/components/custom/action-bar';
import { Badge } from '@/components/custom/badge';
import { Checkbox } from '@/components/custom/checkbox';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableViewOptions } from '@/components/custom/data-table/data-table-view-options';
import { Alert as AlertComponent, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { apiKey, useNdjsonQuery } from '@/hooks/query';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { usePaging } from '@/hooks/use-paged-search';
import { useServerTable } from '@/hooks/use-server-table';
import { readAccessRequestAnswer } from '@/lib/access-requests';
import { parseQueryError } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { createDashboardLink } from '@/lib/dashboard';
import {
    type DataTableColumnDef,
    type DataTableFeatures,
    type DataTableRow,
    tableLoadError,
} from '@/lib/data-table';
import type {
    QualifierSpec,
    SearchSchema,
    SearchState,
} from '@/lib/search-query/search-schema';
import { pluralize } from '@/lib/utils';
import {
    CaretDownIcon,
    CheckIcon,
    CopyIcon,
    WarningCircleIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import {
    type Cell,
    type ColumnVisibilityState,
    type ExpandedState,
} from '@tanstack/react-table';
import React, { useCallback, useEffect, useMemo, useState } from 'react';

type RelationEntry = components['schemas']['EntryWithDepth'];

interface RelationsProps {
    obj: {
        id?: number;
    };
}

function ExpandedRowContent({
    srcId,
    result,
}: {
    srcId: number;
    result: RelationEntry;
}) {
    const [stepId, setStepId] = useState<string | null>(null);

    const isExpandable = result.id !== undefined && result.id !== srcId;

    const {
        data: paths,
        isLoading,
        error,
    } = $api.useQuery(
        'get',
        '/knowledge-graph/paths/',
        {
            params: {
                query: {
                    src: srcId,
                    dsts: [result.id!],
                },
            },
        },
        { enabled: isExpandable },
    );

    const pathSteps = useMemo(() => {
        if (!paths) return [];

        const nodes = new Map<
            number,
            { id: number; name: string; subtype: string; color?: string }
        >();

        const processEntries = (
            entryMap: components['schemas']['EntryListCompressedTree']['entities'],
        ) => {
            Object.entries(entryMap).forEach(([subtype, entries]) => {
                entries.forEach((entry) => {
                    if (typeof entry === 'object' && entry !== null) {
                        nodes.set(entry.id, {
                            id: entry.id,
                            name: entry.name,
                            subtype: subtype,
                            color: (paths.colors as Record<string, string>)[subtype],
                        });
                    }
                });
            });
        };

        processEntries(paths.entries.entities);
        processEntries(paths.entries.artifacts);

        const adj = new Map<number, number[]>();
        paths.relations.forEach((rel) => {
            if (!adj.has(rel.src)) adj.set(rel.src, []);
            if (!adj.has(rel.dst)) adj.set(rel.dst, []);
            adj.get(rel.src)!.push(rel.dst);
            adj.get(rel.dst)!.push(rel.src);
        });

        const queue: number[][] = [[srcId]];
        const visited = new Set<number>([srcId]);
        let foundPath: number[] = [];

        while (queue.length > 0) {
            const path = queue.shift()!;
            const curr = path.at(-1);
            if (curr === undefined) continue;

            if (curr === result.id) {
                foundPath = path;
                break;
            }

            const neighbors = adj.get(curr) || [];
            for (const next of neighbors) {
                if (!visited.has(next)) {
                    visited.add(next);
                    queue.push([...path, next]);
                }
            }
        }

        if (foundPath.length === 0) {
            return Array.from(nodes.values()).map((node) => ({
                id: String(node.id),
                title: node.name,
                description: node.subtype,
                entryId: node.id,
                color: node.color,
                subtype: node.subtype,
            }));
        }

        return foundPath
            .map((id) => {
                const node = nodes.get(id);
                if (!node) return null;
                return {
                    id: String(node.id),
                    title: node.name,
                    description: node.subtype,
                    entryId: node.id,
                    color: node.color,
                    subtype: node.subtype,
                };
            })
            .filter(Boolean) as any[];
    }, [paths, srcId, result.id]);

    const activeStepId = stepId ?? pathSteps[0]?.id ?? null;
    const activeStep = pathSteps.find((s) => s.id === activeStepId) ?? null;

    return (
        <div className='bg-muted/30 border-t'>
            <div className='p-4 flex flex-col gap-6'>
                {isLoading ? (
                    <div className='flex gap-2 p-4'>
                        <Skeleton className='h-8 w-24' />
                        <Skeleton className='h-8 w-32' />
                        <Skeleton className='h-8 w-28' />
                        <Skeleton className='h-8 w-20' />
                    </div>
                ) : pathSteps.length > 0 ? (
                    <>
                        <PathStepper
                            steps={pathSteps}
                            value={activeStepId || pathSteps[0].id}
                            onStepClick={setStepId}
                        />
                        {activeStep && (
                            <div className='pt-4 border-t flex flex-col gap-2'>
                                <div className='flex items-center gap-2'>
                                    <Badge
                                        variant={
                                            activeStep.color ? 'default' : 'secondary'
                                        }
                                        size='sm'
                                        style={
                                            activeStep.color
                                                ? { backgroundColor: activeStep.color }
                                                : undefined
                                        }
                                    >
                                        {activeStep.subtype}
                                    </Badge>
                                    <span className='text-sm font-semibold'>
                                        {activeStep.title}
                                    </span>
                                </div>
                                <div className='text-xs text-muted-foreground'>
                                    ID: {activeStep.entryId}
                                </div>
                            </div>
                        )}
                    </>
                ) : error ? (
                    <div className='text-sm text-destructive text-center p-4'>
                        Couldn't load the path: {parseQueryError(error).detail}
                    </div>
                ) : (
                    <div className='text-sm text-muted-foreground text-center p-4'>
                        No path found.
                    </div>
                )}
            </div>
        </div>
    );
}

/** The steps of a path, each one a button that selects it. Steps before the selected one show a check. */
function PathStepper({
    steps,
    value,
    onStepClick,
}: {
    steps: any[];
    value: string;
    onStepClick: (id: string) => void;
}) {
    const activeIndex = steps.findIndex((step) => step.id === value);
    return (
        <ol className='flex w-full items-center'>
            {steps.map((step, index) => {
                const state =
                    index < activeIndex
                        ? 'completed'
                        : index === activeIndex
                          ? 'active'
                          : 'inactive';
                return (
                    <li key={step.id} className='flex items-center not-last:flex-1'>
                        <button
                            type='button'
                            aria-current={state === 'active' ? 'step' : undefined}
                            onClick={() => onStepClick(step.id)}
                            className='inline-flex items-center gap-3 rounded-full text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
                        >
                            <span
                                data-state={state}
                                className='flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-muted bg-background text-sm font-medium text-muted-foreground transition-colors data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=completed]:border-primary data-[state=completed]:bg-primary data-[state=completed]:text-primary-foreground'
                            >
                                {state === 'completed' ? (
                                    <CheckIcon className='size-4' weight='bold' />
                                ) : (
                                    index + 1
                                )}
                            </span>
                            <span
                                className='max-w-[120px] truncate text-sm font-medium'
                                title={step.title}
                            >
                                {step.title}
                            </span>
                            <span
                                className='max-w-[120px] truncate text-xs text-muted-foreground'
                                title={step.description}
                            >
                                {step.description}
                            </span>
                        </button>
                        {index < steps.length - 1 && (
                            <div
                                aria-hidden='true'
                                data-state={state}
                                className='h-px flex-1 bg-border transition-colors data-[state=completed]:bg-primary'
                            />
                        )}
                    </li>
                );
            })}
        </ol>
    );
}

const DEPTH_OPTIONS = [1, 2, 3, 4, 5] as const;
const DEFAULT_DEPTH = 2;

const DEPTH_QUALIFIER: QualifierSpec = {
    key: 'depth',
    aliases: ['steps'],
    description: 'max. steps',
    kind: 'enum',
    values: DEPTH_OPTIONS.map((d) => ({
        value: String(d),
        label: pluralize(d, 'step'),
    })),
};

export default function Relations({ obj }: RelationsProps) {
    const [appliedSearch, setAppliedSearch] = useState('');
    const [depthValue, setDepthValue] = useState<string>();
    const depth = depthValue ? Number(depthValue) : DEFAULT_DEPTH;
    const [types, setTypes] = useState<string[]>([]);
    const { page, pageSize, onPageChange: setPage, onPageSizeChange } = usePaging(10);

    const { rowSelection, setRowSelection } = usePageRowSelection([
        obj.id,
        depth,
        page,
        pageSize,
        types,
        appliedSearch,
    ]);
    const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({});
    const [expanded, setExpanded] = useState<ExpandedState>({});

    const router = useRouter();

    const queryClient = useQueryClient();
    const requestAccess = useMutation({
        mutationFn: async (entities: string[]) =>
            readAccessRequestAnswer(
                await fetchClient.POST('/entities/access/requests/', {
                    body: { entity_ids: entities.map(Number) },
                }),
            ),
        onSuccess: (answer) => {
            if (answer.sent) return;
            for (const path of [
                '/knowledge-graph/inaccessible/',
                '/knowledge-graph/neighbors/',
            ] as const) {
                void queryClient.invalidateQueries({ queryKey: apiKey(path) });
            }
        },
    });

    const { data: entryClasses } = useNdjsonQuery({
        path: '/entry-classes/stream/',
        meta: { showErrorToast: true },
    });

    const entrySubtypes = useMemo(() => {
        const results = entryClasses ?? [];
        return results.map((c) => c.subtype);
    }, [entryClasses]);

    const searchSchema = useMemo<SearchSchema>(
        () => ({
            qualifiers: [
                {
                    key: 'class',
                    aliases: ['type', 'subtype'],
                    description: 'entry class',
                    kind: 'enum',
                    multiple: true,
                    values: [...entrySubtypes]
                        .sort((a, b) => a.localeCompare(b))
                        .map((value) => ({ value })),
                },
                DEPTH_QUALIFIER,
            ],
        }),
        [entrySubtypes],
    );

    const searchState = useMemo<SearchState>(() => {
        const values: Record<string, string[]> = {};
        if (types.length > 0) values.class = types;
        if (depthValue) values.depth = [depthValue];
        return { q: appliedSearch || undefined, values, dates: {} };
    }, [appliedSearch, types, depthValue]);

    const neighborsQuery = $api.useQuery(
        'get',
        '/knowledge-graph/neighbors/',
        {
            params: {
                query: {
                    src: obj.id!,
                    depth,
                    page,
                    page_size: pageSize,
                    ...(types.length > 0 ? { subtype: types } : {}),
                    ...(appliedSearch ? { search: appliedSearch } : {}),
                },
            },
        },
        { enabled: !!obj.id },
    );
    const { data: neighbors, isLoading } = neighborsQuery;

    const hasNextPage = neighbors?.has_next ?? false;

    const results = useMemo(() => {
        if (!neighbors) return [];
        return neighbors.results ?? [];
    }, [neighbors]);

    const { data: inaccessibleIds = [] } = $api.useQuery(
        'get',
        '/knowledge-graph/inaccessible/',
        {
            params: {
                query: {
                    src: obj.id!,
                    depth,
                },
            },
        },
        {
            enabled: !!obj.id && depth > 0,
            meta: { suppressNotification: true },
            select: (response) => response?.inaccessible_ids ?? [],
        },
    );

    const { reset: resetRequestAccess } = requestAccess;
    useEffect(() => resetRequestAccess(), [obj.id, depth, resetRequestAccess]);

    const hasInaccessible = inaccessibleIds.length > 0;

    const applySearch = useCallback(
        (state: SearchState) => {
            setAppliedSearch(state.q ?? '');
            setTypes(state.values.class ?? []);
            setDepthValue(state.values.depth?.[0]);
            setPage(1);
        },
        [setPage],
    );

    const totalPages = hasNextPage ? page + 1 : page;

    const columns = useMemo<DataTableColumnDef<RelationEntry>[]>(
        () => [
            {
                id: 'select',
                header: ({ table }) => (
                    <Checkbox
                        checked={table.getIsAllPageRowsSelected()}
                        indeterminate={
                            table.getIsSomePageRowsSelected() &&
                            !table.getIsAllPageRowsSelected()
                        }
                        onCheckedChange={(checked) =>
                            table.toggleAllPageRowsSelected(!!checked)
                        }
                        aria-label='Select all'
                    />
                ),
                cell: ({ row }) => (
                    <Checkbox
                        checked={row.getIsSelected()}
                        onCheckedChange={(checked) => row.toggleSelected(!!checked)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label='Select row'
                    />
                ),
                size: 50,
                enableHiding: false,
                enableSorting: false,
            },
            {
                accessorKey: 'subtype',
                id: 'type',
                header: 'Class',
                meta: { label: 'Class' },
                cell: ({ row }) => (
                    <Badge
                        variant={row.original.color ? 'default' : 'secondary'}
                        style={
                            row.original.color
                                ? { backgroundColor: row.original.color }
                                : undefined
                        }
                    >
                        {row.original.subtype}
                    </Badge>
                ),
                enableSorting: false,
            },
            {
                accessorKey: 'name',
                id: 'name',
                header: 'Name',
                meta: { label: 'Name' },
                cell: ({ row }) => (
                    <span className='truncate block max-w-[300px]'>
                        {row.original.name}
                    </span>
                ),
                enableSorting: false,
            },
            {
                accessorKey: 'depth',
                id: 'steps',
                header: 'Steps',
                meta: { label: 'Steps' },
                size: 80,
                cell: ({ row }) => (
                    <span className='text-muted-foreground text-xs whitespace-nowrap'>
                        {row.original.depth != null &&
                            pluralize(row.original.depth, 'step')}
                    </span>
                ),
                enableSorting: false,
            },
            {
                id: 'expand',
                header: '',
                size: 50,
                enableHiding: false,
                enableSorting: false,
                cell: ({ row }) => {
                    const isSameEntry =
                        row.original.id !== undefined && row.original.id === obj.id;
                    const isExpandable = !isSameEntry && row.original.id !== undefined;
                    return isExpandable ? (
                        <div className='flex items-center justify-end'>
                            <CaretDownIcon
                                className={`size-4 text-muted-foreground transition-transform ${row.getIsExpanded() ? 'rotate-180' : ''}`}
                            />
                        </div>
                    ) : null;
                },
            },
        ],
        [obj.id],
    );

    const table = useServerTable({
        data: results,
        columns,
        state: {
            rowSelection,
            columnVisibility,
            expanded,
        },
        getRowId: (row, index) =>
            row.id !== undefined ? String(row.id) : String(index),
        onRowSelectionChange: setRowSelection,
        onColumnVisibilityChange: setColumnVisibility,
        onExpandedChange: setExpanded,
        autoResetExpanded: false,
        page,
        pageSize,
        onPageChange: setPage,
        onPageSizeChange,
        pageCount: totalPages,
        enableRowSelection: true,
    });

    const selectedCount = table.getFilteredSelectedRowModel().rows.length;

    const copyToCSV = useCallback(() => {
        const selection = table.getFilteredSelectedRowModel().rows;
        if (selection.length === 0) return;

        let csvContent = '"class","name"\n';
        selection.forEach((row) => {
            const entryClass = String(row.original.subtype).replace(/"/g, '""');
            const name = String(row.original.name).replace(/"/g, '""');
            csvContent += `"${entryClass}","${name}"\n`;
        });

        void copyText(
            csvContent,
            `Copied ${pluralize(selection.length, 'relation')} as CSV`,
        );
    }, [table]);

    const clearSelection = useCallback(() => {
        table.toggleAllRowsSelected(false);
    }, [table]);

    const toggleRow = useCallback(
        (row: DataTableRow<RelationEntry>) => {
            const result = row.original;
            const isSameEntry = result.id !== undefined && result.id === obj.id;
            const isExpandable = !isSameEntry && result.id !== undefined;
            if (isExpandable) row.toggleExpanded();
        },
        [obj.id],
    );

    const getRowClassName = useCallback(
        (row: DataTableRow<RelationEntry>) => {
            const result = row.original;
            const isSameEntry = result.id !== undefined && result.id === obj.id;
            const isExpandable = !isSameEntry && result.id !== undefined;
            return !isExpandable ? 'opacity-70' : undefined;
        },
        [obj.id],
    );

    const getCellProps = useCallback(
        (cell: Cell<DataTableFeatures, RelationEntry, unknown>) => {
            if (cell.column.id === 'select' || cell.column.id === 'expand') {
                return undefined;
            }
            const result = cell.row.original;
            const dashboardLink = createDashboardLink({
                name: result.name ?? '',
                subtype: result.subtype,
                type: result.type,
            });
            return {
                onClick: (e: React.MouseEvent<HTMLTableCellElement>) => {
                    e.stopPropagation();
                    router.navigate({ to: dashboardLink as any });
                },
            };
        },
        [router],
    );

    const renderSubRow = useCallback(
        (row: DataTableRow<RelationEntry>) => (
            <ExpandedRowContent srcId={obj.id!} result={row.original} />
        ),
        [obj.id],
    );

    return (
        <ScrollArea className='flex w-full flex-col gap-2.5'>
            {hasInaccessible && (
                <AlertComponent variant='default'>
                    <WarningCircleIcon weight='bold' />
                    <AlertDescription>
                        {inaccessibleIds.length} related{' '}
                        {inaccessibleIds.length === 1 ? 'entity is' : 'entities are'}{' '}
                        not accessible
                    </AlertDescription>
                    <Button
                        variant='outline'
                        size='sm'
                        className='ml-auto'
                        onClick={() =>
                            requestAccess.mutate(inaccessibleIds.map(String))
                        }
                        disabled={requestAccess.isPending || requestAccess.data?.sent}
                    >
                        {requestAccess.data?.sent
                            ? 'Access requested'
                            : 'Request access'}
                    </Button>
                </AlertComponent>
            )}

            <DataTable
                table={table}
                {...tableLoadError(neighborsQuery)}
                isLoading={isLoading}
                loadingPlaceholder={
                    <TableSkeleton showToolbar={false} rows={8} columns={5} />
                }
                showPagination={!isLoading}
                onRowClickRow={toggleRow}
                getRowClassName={getRowClassName}
                getCellProps={getCellProps}
                renderSubRow={renderSubRow}
                emptyMessage='No relations found.'
                toolbarEnd={<DataTableViewOptions table={table} align='end' />}
                actionBar={
                    <ActionBar
                        open={selectedCount > 0}
                        onOpenChange={(open) => {
                            if (!open) clearSelection();
                        }}
                    >
                        <ActionBarSelection>
                            {pluralize(selectedCount, 'relation')} selected
                        </ActionBarSelection>
                        <ActionBarSeparator />
                        <ActionBarGroup>
                            <ActionBarItem
                                onClick={copyToCSV}
                                disabled={isLoading || selectedCount === 0}
                            >
                                <CopyIcon weight='bold' />
                                Copy as CSV
                            </ActionBarItem>
                        </ActionBarGroup>
                        <ActionBarSeparator />
                        <ActionBarClose
                            className='px-2 text-sm'
                            onClick={clearSelection}
                        >
                            Clear
                        </ActionBarClose>
                    </ActionBar>
                }
            >
                <SearchInput
                    schema={searchSchema}
                    value={searchState}
                    onApply={applySearch}
                    placeholder='Search relations...'
                />
            </DataTable>
            <ScrollBar orientation='horizontal' />
        </ScrollArea>
    );
}
