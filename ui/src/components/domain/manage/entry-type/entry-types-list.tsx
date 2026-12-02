import PageHeader from '@/components/base/page-header';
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
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { useSearchParamPaging } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { type DataTableColumnDef } from '@/lib/data-table';
import { FREE_TEXT_SCHEMA, type SearchState } from '@/lib/search-query/search-schema';
import { formatDateTime } from '@/lib/utils';
import {
    ClockCounterClockwiseIcon,
    PencilIcon,
    TrashIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import AddEntryTypeForm from './add-entry-type-form';

type EntryClass = components['schemas']['EntryClass'];
type EntryTypeRow = components['schemas']['EntryClassSerializerCount'] & { id: string };

function countLabel(count?: number): string {
    if (count === undefined || count < 0) return '0';
    return count.toLocaleString();
}

export default function EntryTypesList() {
    useDockPanelTab({ title: 'Manage: Entry types', icon: 'manage-entry-types' });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ strict: false }) as any;
    const page = Number(search?.entry_types_page ?? 1) || 1;
    const pageSize = Number(search?.entry_types_pagesize ?? 20) || 20;
    const applied = (search?.entry_types_search ?? '') as string;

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
    const { data: entryClasses, isPending } = $api.useQuery(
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

    const rows = useMemo<EntryTypeRow[]>(() => {
        const results = entryClasses?.results ?? [];
        return results.map((c) => ({ ...c, id: c.subtype }));
    }, [entryClasses?.results]);

    const openSettings = useCallback(
        (id: string | number, tab?: string) => {
            router.navigate({
                to: `/manage/entry-types/${encodeURIComponent(id)}` as any,
                ...(tab ? { search: { tab } as any } : {}),
            });
        },
        [router],
    );

    const deleteEntryTypes = useMutation({
        mutationFn: async (subtypes: string[]) => {
            await Promise.all(
                subtypes.map(async (subtype) => {
                    const { error, response } = await fetchClient.DELETE(
                        '/entry-classes/{class_subtype}/',
                        { params: { path: { class_subtype: subtype } } },
                    );
                    if (error) throw { response, error };
                }),
            );
        },
        onSuccess: (_, subtypes) => {
            toast.success(
                `Successfully deleted ${subtypes.length} entry type${subtypes.length > 1 ? 's' : ''}`,
            );
            clearSelection();
        },
        onSettled: () => {
            for (const queryKey of [
                queryKeys.entryTypes.apiList(),
                queryKeys.entryTypes.stream(),
                ...queryKeys.entryLists(),
            ]) {
                queryClient.invalidateQueries({ queryKey });
            }
        },
    });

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
                    entry_types_page: 1,
                    entry_types_search: state.q || undefined,
                } as any,
                replace: true,
            });
        },
        [search, router, location.pathname],
    );

    const { goToPage, changePageSize } = useSearchParamPaging('entry_types');

    const columns = useMemo<DataTableColumnDef<EntryTypeRow>[]>(
        () => [
            selectColumn<EntryTypeRow>(),
            {
                accessorKey: 'subtype',
                id: 'subtype',
                meta: { label: 'Entry Type' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Entry Type' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='flex max-w-80 flex-col'>
                            <div className='flex h-4 items-center gap-2'>
                                <span className='truncate font-medium'>
                                    {item.subtype}
                                </span>
                            </div>
                            <span className='truncate text-muted-foreground'>
                                {item.description || 'No description'}
                            </span>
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

    const handleEntryTypeAdded = (newEntryType: EntryClass) => {
        setIsAddOpen(false);
        queryClient.invalidateQueries({
            queryKey: queryKeys.entryTypes.apiList(),
        });
        if (newEntryType.subtype) openSettings(newEntryType.subtype);
    };

    return (
        <div className='w-full h-full'>
            <div className='w-full h-full flex flex-col space-y-4'>
                <PageHeader
                    title='Entry Types'
                    description='Manage entry type classifications'
                    actions={
                        isAdmin ? (
                            <TooltipHint label='Create a new entry type'>
                                <Button onClick={openAddDialog}>
                                    <Plus />
                                    Add Entry
                                </Button>
                            </TooltipHint>
                        ) : undefined
                    }
                />
                <div className='px-4 flex-1 flex flex-col'>
                    <div className='flex-1 space-y-4'>
                        <DataTable
                            table={table}
                            showViewOptions
                            isLoading={isPending}
                            onRowClick={(item) => openSettings(item.subtype)}
                            getRowHref={(item) =>
                                `/manage/entry-types/${encodeURIComponent(item.subtype)}`
                            }
                        >
                            <SearchInput
                                schema={FREE_TEXT_SCHEMA}
                                value={searchState}
                                onApply={applySearch}
                                placeholder='Search entry types...'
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
                    {checkedIds.length} entry type
                    {checkedIds.length !== 1 ? 's' : ''} selected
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
                        <DialogTitle>New Entry</DialogTitle>
                        <DialogDescription>Create new entry class</DialogDescription>
                    </DialogHeader>
                    <AddEntryTypeForm onAdd={handleEntryTypeAdded} />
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
                        Are you sure you want to delete {pendingDeleteIds.length} entry
                        type
                        {pendingDeleteIds.length > 1 ? 's' : ''}? This action is
                        irreversible.
                    </>
                }
                confirmPhrase={
                    pendingDeleteIds.length === 1
                        ? pendingDeleteIds[0]
                        : `DELETE ${pendingDeleteIds.length}`
                }
                onConfirm={() => {
                    deleteEntryTypes.mutate(pendingDeleteIds);
                }}
            />
        </div>
    );
}
