import PageHeader from '@/components/base/page-header/page-header';
import { SearchInput } from '@/components/base/search-input/search-input';
import {
    ActionBar,
    ActionBarClose,
    ActionBarGroup,
    ActionBarItem,
    ActionBarSelection,
    ActionBarSeparator,
} from '@/components/custom/action-bar';
import { Badge } from '@/components/custom/badge';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableColumnHeader } from '@/components/custom/data-table/data-table-column-header';
import { DataTableRowActions } from '@/components/custom/data-table/data-table-row-actions';
import { selectColumn } from '@/components/custom/data-table/data-table-select-column';
import { TooltipHint } from '@/components/custom/tooltip';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useAuthState } from '@/hooks/auth/use-auth';
import { queryKeys } from '@/hooks/query';
import { useBulkDelete } from '@/hooks/use-bulk-action';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { useSearchParamPaging } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { type DataTableColumnDef, tableLoadError } from '@/lib/data-table';
import { FREE_TEXT_SCHEMA, type SearchState } from '@/lib/search-query/search-schema';
import { formatDateTime, pluralize } from '@/lib/utils';
import {
    ClockCounterClockwiseIcon,
    PencilIcon,
    TrashIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import AddEntryClassForm from './add-entry-class-form';

type EntryClass = components['schemas']['EntryClass'];
type EntryClassRow = components['schemas']['EntryClassSerializerCount'] & {
    id: string;
};

function countLabel(count?: number): string {
    if (count === undefined || count < 0) return '0';
    return count.toLocaleString();
}

export default function EntryClassesList() {
    useDockPanelTab({ title: 'Entry classes', icon: 'manage-entry-classes' });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ strict: false }) as any;
    const page = Number(search?.entry_classes_page ?? 1) || 1;
    const pageSize = Number(search?.entry_classes_pagesize ?? 20) || 20;
    const applied = (search?.entry_classes_search ?? '') as string;

    const { rowSelection, setRowSelection, checkedIds, clearSelection } =
        usePageRowSelection([page, pageSize, applied]);
    const { isAdmin } = useAuthState();
    const queryClient = useQueryClient();
    const [isAddOpen, setIsAddOpen] = useState(false);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);

    const listQuery = useMemo(() => {
        const trimmed = applied.trim();
        return {
            show_count: true,
            page,
            page_size: pageSize,
            ...(trimmed ? { search: trimmed } : {}),
        };
    }, [page, pageSize, applied]);
    const entryClassesQuery = $api.useQuery(
        'get',
        '/entry-classes/',
        {
            params: { query: listQuery },
        },
        {
            refetchOnWindowFocus: false,
            meta: {
                showErrorToast: false,
                suppressNotification: true,
            },
        },
    );
    const { data: entryClasses, isPending } = entryClassesQuery;

    const rows = useMemo<EntryClassRow[]>(() => {
        const results = entryClasses?.results ?? [];
        return results.map((c) => ({ ...c, id: c.subtype }));
    }, [entryClasses?.results]);

    const openSettings = useCallback(
        (id: string | number, tab?: string) => {
            router.navigate({
                to: `/manage/entry-classes/${encodeURIComponent(id)}` as any,
                ...(tab ? { search: { tab } as any } : {}),
            });
        },
        [router],
    );

    const deleteEntryClasses = useBulkDelete(
        async (subtype) => {
            const { error, response } = await fetchClient.DELETE(
                '/entry-classes/{class_subtype}/',
                { params: { path: { class_subtype: subtype } } },
            );
            if (error) throw { response, error };
        },
        { singular: 'entry class', plural: 'entry classes' },
        {
            onSettled: () => {
                for (const queryKey of [
                    queryKeys.entryClasses.apiList(),
                    queryKeys.entryClasses.stream(),
                    ...queryKeys.entryLists(),
                ]) {
                    queryClient.invalidateQueries({ queryKey });
                }
            },
        },
    );

    const confirmDelete = useCallback((ids: string[]) => {
        if (ids.length === 0) return;
        setPendingDeleteIds(ids);
        setIsDeleteOpen(true);
    }, []);

    const totalPages = useMemo(
        () => Math.max(1, entryClasses?.total_pages ?? 1),
        [entryClasses?.total_pages],
    );

    const searchState = useMemo<SearchState>(
        () => ({ q: applied.trim() || undefined, values: {}, dates: {} }),
        [applied],
    );
    const applySearch = useCallback(
        (state: SearchState) => {
            router.navigate({
                to: location.pathname as any,
                search: {
                    ...search,
                    entry_classes_page: 1,
                    entry_classes_search: state.q || undefined,
                } as any,
                replace: true,
            });
        },
        [search, router, location.pathname],
    );

    const { goToPage, changePageSize } = useSearchParamPaging('entry_classes');

    const columns = useMemo<DataTableColumnDef<EntryClassRow>[]>(
        () => [
            selectColumn<EntryClassRow>(),
            {
                accessorKey: 'subtype',
                id: 'subtype',
                meta: { label: 'Entry Class' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Entry Class' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='flex max-w-80 flex-col'>
                            <span className='truncate font-medium'>{item.subtype}</span>
                            {item.description && (
                                <span className='truncate text-muted-foreground'>
                                    {item.description}
                                </span>
                            )}
                        </div>
                    );
                },
            },
            {
                accessorKey: 'type',
                id: 'type',
                meta: { label: 'Type' },
                size: 28,
                minSize: 28,
                maxSize: 28,
                header: 'Type',
                cell: ({ row }) => (
                    <Badge variant='outline' className='capitalize'>
                        {row.original.type}
                    </Badge>
                ),
                enableSorting: false,
            },
            {
                accessorKey: 'count',
                id: 'count',
                meta: { label: 'Count' },
                size: 28,
                minSize: 28,
                maxSize: 28,
                header: 'Count',
                cell: ({ row }) => {
                    const item = row.original;
                    return <Badge variant='secondary'>{countLabel(item.count)}</Badge>;
                },
                enableSorting: false,
            },
            {
                accessorKey: 'created_at',
                id: 'created_at',
                meta: { label: 'Created At' },
                header: 'Created At',
                cell: ({ row }) => (
                    <div className='w-36'>
                        {formatDateTime(row.original.created_at, '-')}
                    </div>
                ),
                enableSorting: false,
            },
            {
                id: 'actions',
                header: '',
                size: 40,
                minSize: 40,
                maxSize: 40,
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <DataTableRowActions>
                            <DropdownMenuItem
                                onClick={() => openSettings(item.subtype)}
                            >
                                <PencilIcon weight='bold' />
                                Edit
                            </DropdownMenuItem>
                            {isAdmin && (
                                <>
                                    <DropdownMenuItem
                                        onClick={() =>
                                            openSettings(item.subtype, 'history')
                                        }
                                    >
                                        <ClockCounterClockwiseIcon weight='bold' />
                                        History
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                        variant='destructive'
                                        onClick={() => confirmDelete([item.subtype])}
                                    >
                                        <TrashIcon weight='bold' />
                                        Delete
                                    </DropdownMenuItem>
                                </>
                            )}
                        </DataTableRowActions>
                    );
                },
                enableSorting: false,
                enableHiding: false,
            },
        ],
        [isAdmin, openSettings, confirmDelete],
    );

    const table = useServerTable({
        data: rows,
        columns,
        state: {
            rowSelection,
        },
        getRowId: (row, index) => String(row.id ?? index),
        onRowSelectionChange: setRowSelection,
        page,
        pageSize,
        onPageChange: goToPage,
        onPageSizeChange: changePageSize,
        enableRowSelection: true,
        pageCount: totalPages,
        rowCount: entryClasses?.count,
    });

    const openAddDialog = () => {
        setIsAddOpen(true);
    };

    const handleEntryClassAdded = (newEntryClass: EntryClass) => {
        setIsAddOpen(false);
        queryClient.invalidateQueries({
            queryKey: queryKeys.entryClasses.apiList(),
        });
        if (newEntryClass.subtype) openSettings(newEntryClass.subtype);
    };

    return (
        <div className='w-full h-full'>
            <div className='w-full h-full flex flex-col space-y-4'>
                <PageHeader
                    title='Entry Classes'
                    description='Manage entry classes'
                    actions={
                        isAdmin ? (
                            <TooltipHint label='Create a new entry class'>
                                <Button onClick={openAddDialog}>
                                    <Plus />
                                    Add Entry Class
                                </Button>
                            </TooltipHint>
                        ) : undefined
                    }
                />
                <div className='px-4 flex-1 flex flex-col'>
                    <div className='flex-1 space-y-4'>
                        <DataTable
                            table={table}
                            {...tableLoadError(entryClassesQuery)}
                            showViewOptions
                            isLoading={isPending}
                            onRowClick={(item) => openSettings(item.subtype)}
                            getRowHref={(item) =>
                                `/manage/entry-classes/${encodeURIComponent(item.subtype)}`
                            }
                        >
                            <SearchInput
                                schema={FREE_TEXT_SCHEMA}
                                value={searchState}
                                onApply={applySearch}
                                placeholder='Search entry classes...'
                            />
                        </DataTable>
                    </div>
                </div>
            </div>
            <ActionBar
                open={checkedIds.length > 0}
                onOpenChange={(open) => {
                    if (!open) clearSelection();
                }}
            >
                <ActionBarSelection>
                    {pluralize(checkedIds.length, 'entry class', 'entry classes')}{' '}
                    selected
                </ActionBarSelection>
                <ActionBarSeparator />
                <ActionBarGroup>
                    {isAdmin && (
                        <ActionBarItem
                            onClick={() => confirmDelete(checkedIds)}
                            disabled={isPending || checkedIds.length === 0}
                            className='text-destructive'
                        >
                            <TrashIcon weight='bold' />
                            Delete
                        </ActionBarItem>
                    )}
                </ActionBarGroup>
                <ActionBarSeparator />
                <ActionBarClose className='px-2 text-sm' onClick={clearSelection}>
                    Clear
                </ActionBarClose>
            </ActionBar>
            <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
                <DialogContent className='sm:max-w-md'>
                    <DialogHeader>
                        <DialogTitle>New Entry Class</DialogTitle>
                        <DialogDescription>Create new entry class</DialogDescription>
                    </DialogHeader>
                    <AddEntryClassForm onAdd={handleEntryClassAdded} />
                </DialogContent>
            </Dialog>
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={(open) => {
                    setIsDeleteOpen(open);
                    if (!open) setPendingDeleteIds([]);
                }}
                description={
                    <>
                        Are you sure you want to delete{' '}
                        {pluralize(
                            pendingDeleteIds.length,
                            'entry class',
                            'entry classes',
                        )}{' '}
                        and {pendingDeleteIds.length === 1 ? 'its' : 'their'} entries?
                        This action is irreversible.
                    </>
                }
                confirmPhrase={
                    pendingDeleteIds.length === 1
                        ? pendingDeleteIds[0]
                        : `DELETE ${pendingDeleteIds.length}`
                }
                onConfirm={() => {
                    deleteEntryClasses.mutate(pendingDeleteIds);
                }}
            />
        </div>
    );
}
