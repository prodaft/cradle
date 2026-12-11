import { SearchInput } from '@/components/base/search-input/search-input';
import { SettingsHeaderActionsPortal } from '@/components/base/settings-header-actions/settings-header-actions';
import { Badge } from '@/components/custom/badge';
import { type ComboboxOption, SingleCombobox } from '@/components/custom/combobox';
import { DataTable } from '@/components/custom/data-table/data-table';
import { SelectContent } from '@/components/custom/select';
import PageBarButton from '@/components/layout/page-bar-button';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useAuthState } from '@/hooks/auth/use-auth';
import { invalidate, queryKeys } from '@/hooks/query';
import { usePaging } from '@/hooks/use-paged-search';
import { useServerTable } from '@/hooks/use-server-table';
import { type DataTableColumnDef, tableLoadError } from '@/lib/data-table';
import {
    EMPTY_SEARCH_STATE,
    FREE_TEXT_SCHEMA,
    type SearchState,
} from '@/lib/search-query/search-schema';
import { SignOutIcon, UserMinusIcon, UserPlusIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import { type components, teamRoleEnumValues } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

type Team = components['schemas']['Team'];
type TeamMember = components['schemas']['TeamMember'];
type TeamRole = components['schemas']['TeamRoleEnum'];

const ROLE_LABELS = {
    lead: 'Lead',
    member: 'Member',
} satisfies Record<TeamRole, string>;

const ROLE_OPTIONS = teamRoleEnumValues.map((value) => ({
    value,
    label: ROLE_LABELS[value],
}));

interface TeamMembersFormProps {
    team: Team & { id: string };
}

export default function TeamMembersForm({ team }: TeamMembersFormProps) {
    const { isAdmin, userId } = useAuthState();
    const canManage = !!team.can_manage;
    const paging = usePaging();
    const { onPageChange: setPage } = paging;
    const [appliedSearch, setAppliedSearch] = useState('');

    const searchState = useMemo<SearchState>(
        () =>
            appliedSearch
                ? { ...EMPTY_SEARCH_STATE, q: appliedSearch }
                : EMPTY_SEARCH_STATE,
        [appliedSearch],
    );
    const applySearch = useCallback(
        (state: SearchState) => {
            setAppliedSearch(state.q ?? '');
            setPage(1);
        },
        [setPage],
    );
    const [selected, setSelected] = useState<ComboboxOption | null>(null);
    const [newRole, setNewRole] = useState<TeamRole>('member');
    const [isAddOpen, setIsAddOpen] = useState(false);

    useEffect(() => {
        if (isAddOpen) return;
        setSelected(null);
        setNewRole('member');
    }, [isAddOpen]);

    const membersQuery = $api.useQuery('get', '/teams/{team_id}/members/', {
        params: {
            path: { team_id: team.id },
            query: {
                page: paging.page,
                page_size: paging.pageSize,
                ...(appliedSearch ? { search: appliedSearch } : {}),
            },
        },
    });
    const { data: membersPage, isPending, isFetching } = membersQuery;

    const invalidateOnChange = [
        ...invalidate(...queryKeys.teams.all()),
        { queryKey: queryKeys.access.entityUsers() },
        { queryKey: queryKeys.access.users() },
    ];

    const searchCandidates = async (search: string): Promise<ComboboxOption[]> => {
        const { data, error, response } = await fetchClient.GET(
            '/teams/{team_id}/candidates/',
            {
                params: {
                    path: { team_id: team.id },
                    query: { page_size: 20, ...(search ? { search } : {}) },
                },
            },
        );
        if (error) throw { response, error };
        return (data?.results ?? []).map((user) => ({
            value: user.id as string,
            label: `${user.username}${user.role === 'manager' ? ' (manager)' : ''}`,
        }));
    };

    const addMember = useMutation({
        mutationFn: async () => {
            if (!selected) return;
            const { error, response } = await fetchClient.POST(
                '/teams/{team_id}/members/',
                {
                    params: { path: { team_id: team.id } },
                    body: { user_id: selected.value, role: newRole },
                },
            );
            if (error) throw { response, error };
        },
        meta: { successMessage: 'Member added', invalidateQueries: invalidateOnChange },
        onSuccess: () => setIsAddOpen(false),
    });

    const changeRole = useMutation({
        mutationFn: async ({
            memberId,
            role,
        }: {
            memberId: string;
            role: TeamRole;
        }) => {
            const { error, response } = await fetchClient.PATCH(
                '/teams/{team_id}/members/{user_id}/',
                {
                    params: { path: { team_id: team.id, user_id: memberId } },
                    body: { role },
                },
            );
            if (error) throw { response, error };
        },
        meta: { successMessage: 'Role updated', invalidateQueries: invalidateOnChange },
    });

    const removeMember = useMutation({
        mutationFn: async (memberId: string) => {
            const { error, response } = await fetchClient.DELETE(
                '/teams/{team_id}/members/{user_id}/',
                { params: { path: { team_id: team.id, user_id: memberId } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'Member removed',
            invalidateQueries: invalidateOnChange,
        },
    });

    const columns = useMemo<DataTableColumnDef<TeamMember>[]>(
        () => [
            {
                id: 'username',
                header: 'User',
                meta: { label: 'User' },
                cell: ({ row }) => (
                    <span className='font-medium'>{row.original.user.username}</span>
                ),
            },
            {
                id: 'user_role',
                header: 'Platform role',
                meta: { label: 'Platform role' },
                cell: ({ row }) => (
                    <span className='text-muted-foreground capitalize'>
                        {row.original.user_role}
                    </span>
                ),
                size: 120,
            },
            {
                id: 'role',
                header: 'Team role',
                meta: { label: 'Team role' },
                enableHiding: false,
                cell: ({ row }) => {
                    const member = row.original;
                    if (!isAdmin) {
                        return (
                            <Badge
                                variant={
                                    member.role === 'lead' ? 'default' : 'secondary'
                                }
                            >
                                {ROLE_LABELS[member.role ?? 'member']}
                            </Badge>
                        );
                    }
                    return (
                        <Select
                            items={ROLE_OPTIONS}
                            value={member.role}
                            onValueChange={(role) =>
                                role &&
                                role !== member.role &&
                                changeRole.mutate({
                                    memberId: member.user.id as string,
                                    role: role as TeamRole,
                                })
                            }
                            disabled={changeRole.isPending}
                        >
                            <SelectTrigger className='w-[120px]'>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {ROLE_OPTIONS.map((option) => (
                                    <SelectItem key={option.value} value={option.value}>
                                        {option.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    );
                },
                size: 140,
            },
            {
                id: 'actions',
                header: '',
                enableHiding: false,
                cell: ({ row }) => {
                    const member = row.original;
                    const memberId = member.user.id as string;
                    const isSelf = memberId === userId;
                    const canRemove =
                        isSelf || isAdmin || (canManage && member.role !== 'lead');
                    if (!canRemove) return null;
                    return (
                        <Button
                            variant='ghost'
                            size='sm'
                            disabled={removeMember.isPending}
                            onClick={() => removeMember.mutate(memberId)}
                        >
                            {isSelf ? (
                                <>
                                    <SignOutIcon weight='bold' />
                                    Leave
                                </>
                            ) : (
                                <>
                                    <UserMinusIcon weight='bold' />
                                    Remove
                                </>
                            )}
                        </Button>
                    );
                },
                size: 110,
            },
        ],
        [isAdmin, canManage, userId, changeRole, removeMember],
    );

    const table = useServerTable({
        ...paging,
        data: membersPage?.results ?? [],
        columns,
        pageCount: Math.max(1, membersPage?.total_pages ?? 1),
        rowCount: membersPage?.count,
        getRowId: (row) => row.user.id as string,
    });

    return (
        <div className='space-y-4'>
            {canManage && (
                <SettingsHeaderActionsPortal>
                    <PageBarButton
                        label='Add member'
                        onClick={() => setIsAddOpen(true)}
                    >
                        <UserPlusIcon weight='bold' />
                    </PageBarButton>
                </SettingsHeaderActionsPortal>
            )}
            <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
                <DialogContent className='sm:max-w-md'>
                    <DialogHeader>
                        <DialogTitle>Add member</DialogTitle>
                        <DialogDescription>
                            Add a user to {team.name}. They will be notified.
                        </DialogDescription>
                    </DialogHeader>
                    <FieldGroup className='gap-4'>
                        <Field>
                            <FieldContent>
                                <FieldLabel>
                                    User
                                    <span className='text-destructive ml-1'>*</span>
                                </FieldLabel>
                                <SingleCombobox
                                    value={selected}
                                    onChange={setSelected}
                                    onSearch={searchCandidates}
                                    placeholder='Search users...'
                                    emptyText='No users found'
                                />
                            </FieldContent>
                        </Field>
                        {isAdmin && (
                            <Field>
                                <FieldContent>
                                    <FieldLabel>Role</FieldLabel>
                                    <Select
                                        items={ROLE_OPTIONS}
                                        value={newRole}
                                        onValueChange={(role) =>
                                            role && setNewRole(role as TeamRole)
                                        }
                                    >
                                        <SelectTrigger className='w-full'>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {ROLE_OPTIONS.map((option) => (
                                                <SelectItem
                                                    key={option.value}
                                                    value={option.value}
                                                >
                                                    {option.label}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <FieldDescription>
                                        Leads add members, grant the team access to
                                        entities and create entities for the team.
                                    </FieldDescription>
                                </FieldContent>
                            </Field>
                        )}
                    </FieldGroup>
                    <DialogFooter>
                        <DialogClose
                            render={
                                <Button
                                    type='button'
                                    variant='outline'
                                    disabled={addMember.isPending}
                                />
                            }
                        >
                            Cancel
                        </DialogClose>
                        <Button
                            disabled={!selected || addMember.isPending}
                            onClick={() => addMember.mutate()}
                        >
                            {addMember.isPending ? (
                                <Spinner />
                            ) : (
                                <UserPlusIcon weight='bold' />
                            )}
                            Add
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <DataTable
                table={table}
                {...tableLoadError(membersQuery)}
                density='compact'
                isLoading={isPending}
                emptyMessage={
                    appliedSearch
                        ? 'No members match your search'
                        : 'This team has no members yet'
                }
                showPagination={(membersPage?.count ?? 0) > 0 || isFetching}
            >
                <SearchInput
                    schema={FREE_TEXT_SCHEMA}
                    value={searchState}
                    onApply={applySearch}
                    placeholder='Search members...'
                />
            </DataTable>
        </div>
    );
}
