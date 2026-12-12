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
    UsersThreeIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import AddTeamForm from './add-team-form';

type Team = components['schemas']['Team'];
type TeamRow = Team & { id: string };

export default function TeamsList() {
    useDockPanelTab({ title: 'Teams', icon: 'manage-teams' });
    const router = useRouter();
    const location = useRouterState({ select: (state) => state.location });
    const search = useSearch({ strict: false }) as any;
    const page = Number(search?.teams_page ?? 1) || 1;
    const pageSize = Number(search?.teams_pagesize ?? 20) || 20;
    const applied = ((search?.teams_search ?? '') as string).trim();

    const { isAdmin } = useAuthState();
    const queryClient = useQueryClient();
    const [isAddOpen, setIsAddOpen] = useState(false);
    const { rowSelection, setRowSelection, checkedIds, clearSelection } =
        usePageRowSelection([page, pageSize, applied]);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);

    const teamsQuery = $api.useQuery('get', '/teams/', {
        params: {
            query: {
                page,
                page_size: pageSize,
                ...(applied ? { search: applied } : {}),
            },
        },
    });
    const { data: teamsPage, isPending } = teamsQuery;

    const rows = (teamsPage?.results ?? []) as TeamRow[];

    const deleteTeams = useBulkDelete(
        async (teamId) => {
            const { error, response } = await fetchClient.DELETE('/teams/{team_id}/', {
                params: { path: { team_id: teamId } },
            });
            if (error) throw { response, error };
        },
        { singular: 'team' },
        {
            onSettled: () => {
                for (const queryKey of [
                    ...queryKeys.teams.all(),
                    queryKeys.access.entityUsers(),
                    queryKeys.access.users(),
                    queryKeys.entities.details(),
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

    const openSettings = useCallback(
        (id: string | number, tab?: string) => {
            router.navigate({
                to: `/manage/teams/${id}` as any,
                ...(tab ? { search: { tab } as any } : {}),
            });
        },
        [router],
    );

    const navigateSearch = useCallback(
        (patch: Record<string, unknown>) => {
            router.navigate({
                to: location.pathname as any,
                search: { ...search, ...patch } as any,
                replace: true,
            });
        },
        [router, location.pathname, search],
    );

    const { goToPage, changePageSize } = useSearchParamPaging('teams');

    const searchState = useMemo<SearchState>(
        () => ({ q: applied || undefined, values: {}, dates: {} }),
        [applied],
    );

    const columns = useMemo<DataTableColumnDef<TeamRow>[]>(
        () => [
            ...(isAdmin ? [selectColumn<TeamRow>()] : []),
            {
                accessorKey: 'name',
                id: 'name',
                meta: { label: 'Name' },
                size: 300,
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Name' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='flex max-w-80 flex-col'>
                            <span className='truncate font-medium'>{item.name}</span>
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
                accessorKey: 'member_count',
                id: 'member_count',
                meta: { label: 'Members' },
                header: 'Members',
                cell: ({ row }) => row.original.member_count ?? 0,
                size: 80,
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
                            <DropdownMenuItem
                                onClick={() => openSettings(item.id, 'members')}
                            >
                                <UsersThreeIcon weight='bold' />
                                Members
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
                                        onClick={() => confirmDelete([item.id])}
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
        state: { rowSelection },
        getRowId: (row) => row.id,
        onRowSelectionChange: setRowSelection,
        page,
        pageSize,
        onPageChange: goToPage,
        onPageSizeChange: changePageSize,
        enableRowSelection: isAdmin,
        pageCount: Math.max(1, teamsPage?.total_pages ?? 1),
        rowCount: teamsPage?.count,
    });

    const handleCreated = (team: Team) => {
        setIsAddOpen(false);
        queryClient.invalidateQueries({ queryKey: queryKeys.teams.lists() });
        if (team.id) openSettings(team.id);
    };

    const deleteCount = pendingDeleteIds.length;
    const teamName =
        deleteCount === 1
            ? rows.find((r) => r.id === pendingDeleteIds[0])?.name
            : undefined;
    const phrase = teamName ?? (deleteCount > 1 ? `DELETE ${deleteCount}` : 'DELETE');
    const message =
        deleteCount === 1
            ? 'Are you sure you want to delete this team? Members lose the access they had through it and entities it owned become unowned. This action is irreversible.'
            : `Are you sure you want to delete ${deleteCount} teams? Members lose the access they had through them and entities they owned become unowned. This action is irreversible.`;

    return (
        <div className='w-full h-full'>
            <div className='w-full h-full flex flex-col space-y-4'>
                <PageHeader
                    title='Teams'
                    description='Groups of users that share access to entities'
                    actions={
                        isAdmin ? (
                            <TooltipHint label='Create a new team'>
                                <Button onClick={() => setIsAddOpen(true)}>
                                    <Plus />
                                    Add Team
                                </Button>
                            </TooltipHint>
                        ) : undefined
                    }
                />
                <div className='px-4 flex-1 flex flex-col'>
                    <div className='flex-1 space-y-4'>
                        <DataTable
                            table={table}
                            {...tableLoadError(teamsQuery)}
                            showViewOptions
                            isLoading={isPending}
                            emptyMessage={
                                applied ? 'No teams match your search' : 'No teams yet'
                            }
                            onRowClick={(team) => openSettings(team.id)}
                            getRowHref={(team) => `/manage/teams/${team.id}`}
                        >
                            <SearchInput
                                schema={FREE_TEXT_SCHEMA}
                                value={searchState}
                                onApply={(state) =>
                                    navigateSearch({
                                        teams_page: 1,
                                        teams_search: state.q || undefined,
                                    })
                                }
                                placeholder='Search teams...'
                            />
                        </DataTable>
                    </div>
                </div>
            </div>
            <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
                <DialogContent className='sm:max-w-md'>
                    <DialogHeader>
                        <DialogTitle>New Team</DialogTitle>
                        <DialogDescription>
                            Create a team, then add its leads and members
                        </DialogDescription>
                    </DialogHeader>
                    <AddTeamForm onAdd={handleCreated} />
                </DialogContent>
            </Dialog>
            <ActionBar
                open={checkedIds.length > 0}
                onOpenChange={(open) => {
                    if (!open) clearSelection();
                }}
            >
                <ActionBarSelection>
                    {pluralize(checkedIds.length, 'team')} selected
                </ActionBarSelection>
                <ActionBarSeparator />
                <ActionBarGroup>
                    <ActionBarItem
                        onClick={() => confirmDelete(checkedIds)}
                        disabled={isPending || checkedIds.length === 0}
                        className='text-destructive'
                    >
                        <TrashIcon weight='bold' />
                        Delete
                    </ActionBarItem>
                </ActionBarGroup>
                <ActionBarSeparator />
                <ActionBarClose className='px-2 text-sm' onClick={clearSelection}>
                    Clear
                </ActionBarClose>
            </ActionBar>
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={(open) => {
                    setIsDeleteOpen(open);
                    if (!open) setPendingDeleteIds([]);
                }}
                description={message}
                confirmPhrase={phrase}
                onConfirm={() => {
                    if (pendingDeleteIds.length > 0) {
                        deleteTeams.mutate(pendingDeleteIds);
                    }
                    setPendingDeleteIds([]);
                    setIsDeleteOpen(false);
                }}
            />
        </div>
    );
}
