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
import AddEntityForm from './add-entity-form';

type Entity = components['schemas']['Entity'];
type EntityRow = Entity & { id: number };

export default function EntitiesList() {
    useDockPanelTab({ title: 'Manage: Entities', icon: 'manage-entities' });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ strict: false }) as any;
    const page = Number(search?.entities_page ?? 1) || 1;
    const pageSize = Number(search?.entities_pagesize ?? 20) || 20;
    const applied = (search?.entities_search ?? '') as string;

    const { rowSelection, setRowSelection, checkedIds, clearSelection } =
        usePageRowSelection([page, pageSize, applied]);
    const { isAdmin } = useAuthState();
    const queryClient = useQueryClient();
    const [isAddOpen, setIsAddOpen] = useState(false);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);

    const trimmed = applied.trim();
    const listQuery = useMemo(
        () => ({
            type: 'entity' as const,
            page,
            page_size: pageSize,
            ...(trimmed ? { search: trimmed } : {}),
        }),
        [page, pageSize, trimmed],
    );
    const { data: entitiesPage, isPending } = $api.useQuery(
        'get',
        '/query/',
        {
            params: { query: listQuery },
        },
        {
            meta: {
                showErrorToast: false,
                suppressNotification: true,
            },
        },
    );

    const rows = (entitiesPage?.results ?? []) as EntityRow[];

    const openSettings = useCallback(
        (id: string | number, tab?: string) => {
            router.navigate({
                to: `/manage/entities/${id}` as any,
                ...(tab ? { search: { tab } as any } : {}),
            });
        },
        [router],
    );

    const deleteEntities = useMutation({
        mutationFn: async (entityIds: string[]) => {
            await Promise.all(
                entityIds.map(async (entityId) => {
                    const { error, response } = await fetchClient.DELETE(
                        '/entities/{entity_id}/',
                        { params: { path: { entity_id: Number(entityId) } } },
                    );
                    if (error) throw { response, error };
                }),
            );
        },
        onSuccess: (_, entityIds) => {
            toast.success(
                `Successfully deleted ${entityIds.length} ${entityIds.length > 1 ? 'entities' : 'entity'}`,
            );
            clearSelection();
        },
        onSettled: () => {
            for (const queryKey of queryKeys.entryLists()) {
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
        () => Math.max(1, entitiesPage?.total_pages ?? 1),
        [entitiesPage],
    );
    const searchState = useMemo<SearchState>(
        () => ({ q: trimmed || undefined, values: {}, dates: {} }),
        [trimmed],
    );
    const applySearch = useCallback(
        (state: SearchState) => {
            router.navigate({
                to: location.pathname as any,
                search: {
                    ...search,
                    entities_page: 1,
                    entities_search: state.q || undefined,
                } as any,
                replace: true,
            });
        },
        [search, router, location.pathname],
    );

    const { goToPage, changePageSize } = useSearchParamPaging('entities');

    const columns = useMemo<DataTableColumnDef<EntityRow>[]>(
        () => [
            selectColumn<EntityRow>(),
            {
                accessorKey: 'name',
                id: 'name',
                meta: { label: 'Name' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Name' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='flex max-w-80 flex-col'>
                            <div className='flex h-4 items-center gap-2'>
                                <span className='truncate font-medium'>
                                    {item.name}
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
                accessorKey: 'subtype',
                id: 'subtype',
                meta: { label: 'Type' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Type' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return <Badge variant='outline'>{item.subtype || 'unknown'}</Badge>;
                },
            },
            {
                accessorKey: 'is_public',
                id: 'is_public',
                meta: { label: 'Visibility' },
                size: 28,
                minSize: 28,
                maxSize: 28,
                header: 'Visibility',
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <Badge variant={item.is_public ? 'default' : 'secondary'}>
                            {item.is_public ? 'Public' : 'Private'}
                        </Badge>
                    );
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
                            <DropdownMenuItem onClick={() => openSettings(item.id)}>
                                <PencilIcon weight='bold' />
                                Edit
                            </DropdownMenuItem>
                            {isAdmin && (
                                <>
                                    <DropdownMenuItem
                                        onClick={() => openSettings(item.id, 'history')}
                                    >
                                        <ClockCounterClockwiseIcon weight='bold' />
                                        History
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                        variant='destructive'
                                        onClick={() => confirmDelete([String(item.id)])}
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
        rowCount: entitiesPage?.count,
    });

    const openAddDialog = () => {
        setIsAddOpen(true);
    };

    const handleCreated = (entity: Entity) => {
        setIsAddOpen(false);
        queryClient.invalidateQueries({ queryKey: queryKeys.entities.lists() });
        if (entity.id) {
            openSettings(entity.id);
        }
    };

    const deleteTarget =
        pendingDeleteIds.length === 1
            ? rows.find((e) => String(e.id) === pendingDeleteIds[0])
            : undefined;
    const deletePhrase =
        pendingDeleteIds.length === 1
            ? deleteTarget
                ? `${deleteTarget.subtype}:${deleteTarget.name}`
                : 'DELETE'
            : `DELETE ${pendingDeleteIds.length}`;

    return (
        <div className='w-full h-full'>
            <div className='w-full h-full flex flex-col space-y-4'>
                <PageHeader
                    title='Entities'
                    description='Manage entities and their properties'
                    actions={
                        isAdmin ? (
                            <TooltipHint label='Create a new entity'>
                                <Button onClick={openAddDialog}>
                                    <Plus />
                                    Add Entity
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
                            onRowClick={(item) => openSettings(item.id)}
                            getRowHref={(item) => `/manage/entities/${item.id}`}
                        >
                            <SearchInput
                                schema={FREE_TEXT_SCHEMA}
                                value={searchState}
                                onApply={applySearch}
                                placeholder='Search entities...'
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
                    {checkedIds.length} entit
                    {checkedIds.length !== 1 ? 'ies' : 'y'} selected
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
                        <DialogTitle>New Entity</DialogTitle>
                        <DialogDescription>Create new entity</DialogDescription>
                    </DialogHeader>
                    <AddEntityForm onAdd={handleCreated} />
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
                        Are you sure you want to delete {pendingDeleteIds.length} entit
                        {pendingDeleteIds.length > 1 ? 'ies' : 'y'}? This will keep
                        their related notes but remove the links to them.
                    </>
                }
                confirmPhrase={deletePhrase}
                onConfirm={() => deleteEntities.mutate(pendingDeleteIds)}
            />
        </div>
    );
}
