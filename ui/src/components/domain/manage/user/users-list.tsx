import PageHeader from '@/components/base/page-header';
import { SearchInput } from '@/components/base/search-input/search-input';
import { StatusTag } from '@/components/base/status-icon/status-tag';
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
import type { SearchSchema, SearchState } from '@/lib/search-query/search-schema';
import { formatDateTime } from '@/lib/utils';
import { roleBadgeVariant, USER_ROLE_LABELS, USER_ROLE_OPTIONS } from '@/utils/auth';
import {
    ClockCounterClockwiseIcon,
    LockKeyIcon,
    PencilIcon,
    TrashIcon,
    UserPlusIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { formatDistanceToNowStrict } from 'date-fns';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import AddUserForm from './add-user-form';

type UserRow = components['schemas']['UserRetrieve'];

function lastActiveLabel(lastActiveAt: string): string {
    const date = new Date(lastActiveAt);
    if (Date.now() - date.getTime() < 60_000) return 'Just now';
    return formatDistanceToNowStrict(date, { addSuffix: true });
}

const SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        { key: 'role', kind: 'enum', description: 'role', values: USER_ROLE_OPTIONS },
    ],
};

export default function UsersList() {
    useDockPanelTab({ title: 'Manage: Users', icon: 'manage-users' });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({ strict: false }) as any;
    const page = Number(search?.users_page ?? 1) || 1;
    const pageSize = Number(search?.users_pagesize ?? 20) || 20;
    const applied = (search?.users_search ?? '') as string;
    const appliedRole = USER_ROLE_OPTIONS.find(
        (r) => r.value === search?.users_role,
    )?.value;
    const searchState = useMemo<SearchState>(() => {
        const values: SearchState['values'] = appliedRole
            ? { role: [appliedRole] }
            : {};
        return { q: applied || undefined, values, dates: {} };
    }, [applied, appliedRole]);

    const { rowSelection, setRowSelection, checkedIds, clearSelection } =
        usePageRowSelection([page, pageSize, applied, appliedRole]);
    const { userId: selfId } = useAuthState();
    const queryClient = useQueryClient();
    const [isAddUserOpen, setIsAddUserOpen] = useState(false);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);

    const listQuery = useMemo(() => {
        const trimmed = applied.trim();
        return {
            page,
            page_size: pageSize,
            ...(trimmed ? { search: trimmed } : {}),
            ...(appliedRole ? { role: appliedRole } : {}),
        };
    }, [page, pageSize, applied, appliedRole]);
    const { data: usersPage, isPending } = $api.useQuery(
        'get',
        '/users/',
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

    const rows = useMemo(() => usersPage?.results ?? [], [usersPage]);

    const selectionHasOtherAdmin = useMemo(
        () =>
            checkedIds.some((id) => {
                const row = rows.find((r) => String(r.id) === id);
                return row?.role === 'admin' && row.id !== selfId;
            }),
        [checkedIds, rows, selfId],
    );

    const deleteUsers = useMutation({
        mutationFn: async (userIds: string[]) => {
            await Promise.all(
                userIds.map(async (userId) => {
                    const { error, response } = await fetchClient.DELETE(
                        '/users/{user_id}/',
                        { params: { path: { user_id: userId } } },
                    );
                    if (error) throw { response, error };
                }),
            );
        },
        onSuccess: (_, userIds) => {
            toast.success(
                `Successfully deleted ${userIds.length} user${userIds.length > 1 ? 's' : ''}`,
            );
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: queryKeys.users.apiList() });
        },
    });

    const openSettings = useCallback(
        (id: string | number, tab?: string) => {
            router.navigate({
                to: `/manage/users/${id}` as any,
                ...(tab ? { search: { tab } as any } : {}),
            });
        },
        [router],
    );

    const openAddUser = () => {
        setIsAddUserOpen(true);
    };

    const handleUserCreated = (newUser: UserRow) => {
        setIsAddUserOpen(false);
        queryClient.invalidateQueries({ queryKey: queryKeys.users.apiList() });
        if (newUser.id) openSettings(newUser.id);
    };

    const confirmDelete = useCallback((ids: string[]) => {
        if (ids.length === 0) return;
        setPendingDeleteIds(ids);
        setIsDeleteOpen(true);
    }, []);

    const totalPages = Math.max(1, usersPage?.total_pages ?? 1);

    const applySearch = useCallback(
        (state: SearchState) => {
            router.navigate({
                to: location.pathname as any,
                search: {
                    ...search,
                    users_page: 1,
                    users_search: state.q || undefined,
                    users_role: state.values.role?.[0] || undefined,
                } as any,
                replace: true,
            });
        },
        [search, router, location.pathname],
    );

    const { goToPage, changePageSize } = useSearchParamPaging('users');

    const columns = useMemo<DataTableColumnDef<UserRow>[]>(
        () => [
            selectColumn<UserRow>(),
            {
                accessorKey: 'username',
                id: 'username',
                meta: { label: 'User' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='User' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='flex max-w-80 flex-col'>
                            {/* One text line high, so the taller status tag does not grow the row. */}
                            <div className='flex h-4 items-center gap-2'>
                                <span className='truncate font-medium'>
                                    {item.username}
                                </span>
                                <StatusTag
                                    status={item.is_active ? 'active' : 'inactive'}
                                />
                            </div>
                            <span className='truncate text-muted-foreground'>
                                {item.email}
                            </span>
                        </div>
                    );
                },
            },
            {
                accessorKey: 'role',
                id: 'role',
                meta: { label: 'Role' },
                header: 'Role',
                cell: ({ row }) => {
                    const item = row.original;
                    const role = item.role;
                    if (!role) return <span className='text-muted-foreground'>-</span>;
                    return (
                        <Badge variant={roleBadgeVariant(role)}>
                            {USER_ROLE_LABELS[role]}
                        </Badge>
                    );
                },
                enableSorting: false,
            },
            {
                accessorKey: 'last_active_at',
                id: 'last_active_at',
                meta: { label: 'Last Active' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Last Active' />
                ),
                cell: ({ row }) => {
                    const lastActiveAt = row.original.last_active_at;
                    if (!lastActiveAt)
                        return <span className='text-muted-foreground'>Never</span>;
                    return (
                        <TooltipHint label={formatDateTime(lastActiveAt)}>
                            <span className='text-muted-foreground'>
                                {lastActiveLabel(lastActiveAt)}
                            </span>
                        </TooltipHint>
                    );
                },
            },
            {
                accessorKey: 'date_joined',
                id: 'date_joined',
                meta: { label: 'Created At' },
                header: 'Created At',
                cell: ({ row }) => (
                    <div className='w-36'>
                        {formatDateTime(row.original.date_joined, '-')}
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
                    const userId = item.id;
                    if (!userId) return null;
                    return (
                        <DataTableRowActions>
                            <DropdownMenuItem onClick={() => openSettings(userId)}>
                                <PencilIcon weight='bold' />
                                Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => openSettings(userId, 'permissions')}
                            >
                                <LockKeyIcon weight='bold' />
                                Permissions
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => openSettings(userId, 'history')}
                            >
                                <ClockCounterClockwiseIcon weight='bold' />
                                History
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                variant='destructive'
                                onClick={() => confirmDelete([userId])}
                                disabled={item.role === 'admin' && userId !== selfId}
                            >
                                <TrashIcon weight='bold' />
                                Delete
                            </DropdownMenuItem>
                        </DataTableRowActions>
                    );
                },
                enableSorting: false,
                enableHiding: false,
            },
        ],
        [openSettings, confirmDelete, selfId],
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
        rowCount: usersPage?.count,
    });

    const deleteCount = pendingDeleteIds.length;
    const username =
        deleteCount === 1
            ? rows.find((r) => r.id === pendingDeleteIds[0])?.username
            : undefined;
    const phrase = username ?? (deleteCount > 1 ? `DELETE ${deleteCount}` : 'DELETE');
    const message =
        deleteCount === 1
            ? 'Are you sure you want to delete this user? This action is irreversible.'
            : `Are you sure you want to delete ${deleteCount} user${deleteCount !== 1 ? 's' : ''}? This action is irreversible.`;

    return (
        <div className='w-full h-full'>
            <div className='w-full h-full flex flex-col space-y-4'>
                <PageHeader
                    title='Users'
                    description='Manage user accounts and permissions'
                    actions={
                        <TooltipHint label='Create a new user account'>
                            <Button onClick={openAddUser}>
                                <UserPlusIcon weight='bold' />
                                Add User
                            </Button>
                        </TooltipHint>
                    }
                />
                <div className='px-4 flex-1 flex flex-col'>
                    <div className='flex-1 space-y-4'>
                        <DataTable
                            table={table}
                            showViewOptions
                            isLoading={isPending}
                            onRowClick={(item) => item.id && openSettings(item.id)}
                            getRowHref={(item) => `/manage/users/${item.id}`}
                        >
                            <SearchInput
                                schema={SEARCH_SCHEMA}
                                value={searchState}
                                onApply={applySearch}
                                placeholder='Search users...'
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
                    {checkedIds.length} user
                    {checkedIds.length !== 1 ? 's' : ''} selected
                </ActionBarSelection>
                <ActionBarSeparator />
                <ActionBarGroup>
                    <ActionBarItem
                        onClick={() => confirmDelete(checkedIds)}
                        disabled={
                            isPending ||
                            checkedIds.length === 0 ||
                            selectionHasOtherAdmin
                        }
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
            <Dialog open={isAddUserOpen} onOpenChange={setIsAddUserOpen}>
                <DialogContent className='sm:max-w-md'>
                    <DialogHeader>
                        <DialogTitle>Add User</DialogTitle>
                        <DialogDescription>Create a new user account</DialogDescription>
                    </DialogHeader>
                    <AddUserForm onAdd={handleUserCreated} />
                </DialogContent>
            </Dialog>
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
                        deleteUsers.mutate(pendingDeleteIds, {
                            onSuccess: () => clearSelection(),
                        });
                    }
                    setPendingDeleteIds([]);
                    setIsDeleteOpen(false);
                }}
            />
        </div>
    );
}
