import { SearchInput } from '@/components/base/search-input/search-input';
import { SettingsHeaderActionsPortal } from '@/components/base/settings-header-actions/settings-header-actions';
import { Badge } from '@/components/custom/badge';
import { SingleCombobox, type ComboboxOption } from '@/components/custom/combobox';
import { DataTable } from '@/components/custom/data-table/data-table';
import { SelectContent } from '@/components/custom/select';
import { TooltipHint } from '@/components/custom/tooltip';
import { ACCESS_OPTIONS } from '@/components/domain/manage/access-options';
import AddEntityForm from '@/components/domain/manage/entities/add-entity-form';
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
import { invalidate, queryKeys, useNdjsonQuery } from '@/hooks/query';
import { useInRangePage, useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { tableLoadError, type DataTableColumnDef } from '@/lib/data-table';
import { PlusIcon, ShieldPlusIcon, TrashIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';

import {
    TEAM_ACCESS_PARAM_PREFIX,
    teamAccessSearchSchema,
} from './team-settings-search-schema';

type Team = components['schemas']['Team'];
type TeamAccess = components['schemas']['TeamAccess'];
type AccessLevel = (typeof ACCESS_OPTIONS)[number]['value'];

const GRANT_OPTIONS = ACCESS_OPTIONS.filter((option) => option.value !== 'none');

interface TeamAccessFormProps {
    team: Team & { id: string };
}

export default function TeamAccessForm({ team }: TeamAccessFormProps) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const { isManager } = useAuthState();
    const canManage = !!team.can_manage;
    const { data: entityClasses } = useNdjsonQuery({
        path: '/entry-classes/stream/',
        params: { query: { type: 'entity' } },
        staleTime: 5 * 60_000,
    });
    const searchSchema = useMemo(
        () => teamAccessSearchSchema((entityClasses ?? []).map((c) => c.subtype)),
        [entityClasses],
    );
    const { applied, applySearch, ...paging } = useUrlPagedSearch({
        schema: searchSchema,
        prefix: TEAM_ACCESS_PARAM_PREFIX,
    });
    const [selected, setSelected] = useState<ComboboxOption | null>(null);
    const [newAccess, setNewAccess] = useState<AccessLevel>('read');
    const [isGrantOpen, setIsGrantOpen] = useState(false);
    const [isCreateOpen, setIsCreateOpen] = useState(false);

    const handleEntityCreated = (entity: { id?: number }) => {
        setIsCreateOpen(false);
        for (const queryKey of queryKeys.teams.all()) {
            queryClient.invalidateQueries({ queryKey });
        }
        queryClient.invalidateQueries({ queryKey: queryKeys.entities.lists() });
        if (entity.id) {
            router.navigate({ to: `/manage/entities/${entity.id}` as any });
        }
    };

    useEffect(() => {
        if (isGrantOpen) return;
        setSelected(null);
        setNewAccess('read');
    }, [isGrantOpen]);

    const accessQuery = $api.useQuery('get', '/teams/{team_id}/access/', {
        params: {
            path: { team_id: team.id },
            query: {
                page: paging.page,
                page_size: paging.pageSize,
                search: applied.q,
                access: applied.values.access?.[0] as
                    Exclude<AccessLevel, 'none'> | undefined,
                subtype: applied.values.class,
            },
        },
    });
    const { data: accessPage, isPending, isFetching } = accessQuery;
    const outOfRange = useInRangePage(paging.page, paging.onPageChange, accessQuery);

    const searchEntities = async (search: string): Promise<ComboboxOption[]> => {
        const { data, error, response } = await fetchClient.GET('/query/', {
            params: {
                query: { type: 'entity', page_size: 20, ...(search ? { search } : {}) },
            },
        });
        if (error) throw { response, error };
        return (
            (data?.results ?? []) as { id?: number; name: string; subtype?: string }[]
        )
            .filter((entity) => entity.id !== undefined)
            .map((entity) => ({
                value: String(entity.id),
                label: `${entity.subtype}:${entity.name}`,
            }));
    };

    const setAccess = useMutation({
        mutationFn: async ({
            entityId,
            accessType,
        }: {
            entityId: number;
            accessType: AccessLevel;
        }) => {
            const { error, response } = await fetchClient.PUT(
                '/entities/{entity_id}/access/teams/{team_id}/',
                {
                    params: { path: { team_id: team.id, entity_id: entityId } },
                    body: { access_type: accessType },
                },
            );
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'Team access updated',
            invalidateQueries: [
                ...invalidate(...queryKeys.teams.all()),
                { queryKey: queryKeys.access.entityUsers() },
                { queryKey: queryKeys.access.users() },
            ],
        },
    });

    const grant = () => {
        if (!selected) return;
        setAccess.mutate(
            { entityId: Number(selected.value), accessType: newAccess },
            { onSuccess: () => setIsGrantOpen(false) },
        );
    };

    const columns = useMemo<DataTableColumnDef<TeamAccess>[]>(
        () => [
            {
                id: 'subtype',
                header: 'Class',
                meta: { label: 'Class' },
                cell: ({ row }) => (
                    <Badge variant='outline'>{row.original.entity.subtype}</Badge>
                ),
                size: 100,
            },
            {
                id: 'name',
                header: 'Entity',
                meta: { label: 'Entity' },
                cell: ({ row }) => (
                    <div className='flex items-center gap-2'>
                        <span className='font-medium'>{row.original.entity.name}</span>
                        {row.original.is_owner && <Badge>Owner</Badge>}
                    </div>
                ),
            },
            {
                id: 'access',
                header: 'Access',
                meta: { label: 'Access' },
                enableHiding: false,
                cell: ({ row }) => {
                    const { entity, access_type, is_owner } = row.original;
                    if (!canManage || is_owner) {
                        return (
                            <span>
                                {ACCESS_OPTIONS.find((o) => o.value === access_type)
                                    ?.label ?? access_type}
                            </span>
                        );
                    }
                    return (
                        <div
                            className='flex items-center gap-1'
                            onClick={(e) => e.stopPropagation()}
                        >
                            <Select
                                items={GRANT_OPTIONS}
                                value={access_type}
                                onValueChange={(value) =>
                                    value &&
                                    value !== access_type &&
                                    setAccess.mutate({
                                        entityId: entity.id,
                                        accessType: value as AccessLevel,
                                    })
                                }
                                disabled={setAccess.isPending}
                            >
                                <SelectTrigger className='w-[140px]'>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {GRANT_OPTIONS.map((option) => (
                                        <SelectItem
                                            key={option.value}
                                            value={option.value}
                                        >
                                            {option.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <TooltipHint label='Remove access'>
                                <Button
                                    variant='ghost'
                                    size='icon'
                                    aria-label='Remove access'
                                    disabled={setAccess.isPending}
                                    onClick={() =>
                                        setAccess.mutate({
                                            entityId: entity.id,
                                            accessType: 'none',
                                        })
                                    }
                                >
                                    <TrashIcon weight='bold' />
                                </Button>
                            </TooltipHint>
                        </div>
                    );
                },
                size: 200,
            },
        ],
        [canManage, setAccess],
    );

    const table = useServerTable({
        ...paging,
        data: accessPage?.results ?? [],
        columns,
        pageCount: Math.max(1, accessPage?.total_pages ?? 1),
        rowCount: accessPage?.count,
        getRowId: (row) => String(row.entity.id),
    });

    return (
        <div className='space-y-4'>
            {canManage && (
                <SettingsHeaderActionsPortal>
                    <PageBarButton
                        label='New entity'
                        onClick={() => setIsCreateOpen(true)}
                    >
                        <PlusIcon weight='bold' />
                    </PageBarButton>
                    <PageBarButton
                        label='Grant access'
                        onClick={() => setIsGrantOpen(true)}
                    >
                        <ShieldPlusIcon weight='bold' />
                    </PageBarButton>
                </SettingsHeaderActionsPortal>
            )}
            <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
                <DialogContent className='sm:max-w-md'>
                    <DialogHeader>
                        <DialogTitle>New Entity</DialogTitle>
                        <DialogDescription>
                            Create an entity owned by {team.name}. Its members get
                            read-write access.
                        </DialogDescription>
                    </DialogHeader>
                    <AddEntityForm teamId={team.id} onAdd={handleEntityCreated} />
                </DialogContent>
            </Dialog>
            <Dialog open={isGrantOpen} onOpenChange={setIsGrantOpen}>
                <DialogContent className='sm:max-w-md'>
                    <DialogHeader>
                        <DialogTitle>Grant access</DialogTitle>
                        <DialogDescription>
                            Give every member of {team.name} access to an entity.
                        </DialogDescription>
                    </DialogHeader>
                    <FieldGroup className='gap-4'>
                        <Field>
                            <FieldContent>
                                <FieldLabel>
                                    Entity
                                    <span className='text-destructive ml-1'>*</span>
                                </FieldLabel>
                                <SingleCombobox
                                    value={selected}
                                    onChange={setSelected}
                                    onSearch={searchEntities}
                                    placeholder='Search entities...'
                                    emptyText='No entities found'
                                />
                            </FieldContent>
                        </Field>
                        <Field>
                            <FieldContent>
                                <FieldLabel>Access</FieldLabel>
                                <Select
                                    items={GRANT_OPTIONS}
                                    value={newAccess}
                                    onValueChange={(value) =>
                                        value && setNewAccess(value as AccessLevel)
                                    }
                                >
                                    <SelectTrigger className='w-full'>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {GRANT_OPTIONS.map((option) => (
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
                                    You can grant up to your own access to the entity.
                                    Entities owned by another team can only be shared by
                                    that team&apos;s leads.
                                </FieldDescription>
                            </FieldContent>
                        </Field>
                    </FieldGroup>
                    <DialogFooter>
                        <DialogClose
                            render={
                                <Button
                                    type='button'
                                    variant='outline'
                                    disabled={setAccess.isPending}
                                />
                            }
                        >
                            Cancel
                        </DialogClose>
                        <Button
                            disabled={!selected || setAccess.isPending}
                            onClick={grant}
                        >
                            {setAccess.isPending ? (
                                <Spinner />
                            ) : (
                                <PlusIcon weight='bold' />
                            )}
                            Grant
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <DataTable
                table={table}
                {...(outOfRange ? {} : tableLoadError(accessQuery))}
                density='compact'
                isLoading={isPending || outOfRange}
                emptyMessage={
                    applied.q || applied.values.access || applied.values.class
                        ? 'No entities match your search'
                        : 'This team has no entity access yet'
                }
                showPagination={(accessPage?.count ?? 0) > 0 || isFetching}
                onRowClick={(row) =>
                    (isManager || (canManage && row.is_owner)) &&
                    router.navigate({ to: `/manage/entities/${row.entity.id}` as any })
                }
            >
                <SearchInput
                    schema={searchSchema}
                    value={applied}
                    onApply={applySearch}
                    placeholder='Search entities...'
                />
            </DataTable>
        </div>
    );
}
