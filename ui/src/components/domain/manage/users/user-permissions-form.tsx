import { SearchInput } from '@/components/base/search-input/search-input';
import {
    SettingsHeaderActionsPortal,
    SettingsSaveButton,
} from '@/components/base/settings-header-actions/settings-header-actions';
import { Badge } from '@/components/custom/badge';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableViewOptions } from '@/components/custom/data-table/data-table-view-options';
import { SelectContent } from '@/components/custom/select';
import {
    ACCESS_OPTIONS,
    EFFECTIVE_ACCESS_SEARCH_SCHEMA,
} from '@/components/domain/manage/access-options';
import SectionLoadError from '@/components/feedback/section-load-error';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { queryKeys } from '@/hooks/query';
import { useBulkSave } from '@/hooks/use-bulk-action';
import { useInRangePage, useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { type DataTableColumnDef } from '@/lib/data-table';
import {} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useQueryClient } from '@tanstack/react-query';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';

import { PERMISSIONS_PARAM_PREFIX } from './user-settings-search-schema';

interface UserPermissionsFormProps {
    id: string;
    readOnly?: boolean;
}

type AccessEntity = components['schemas']['AccessEntity'];
type AccessType = (typeof ACCESS_OPTIONS)[number]['value'];

interface PermissionEntity {
    id: number;
    name: string;
    effectiveAccess: AccessType;
    teamAccess: AccessType;
}

export default function UserPermissionsForm({
    id,
    readOnly,
}: UserPermissionsFormProps) {
    const [originalAccess, setOriginalAccess] = useState<Record<number, AccessType>>(
        {},
    );
    const [currentAccess, setCurrentAccess] = useState<Record<number, AccessType>>({});
    const { applied, applySearch, ...paging } = useUrlPagedSearch({
        schema: EFFECTIVE_ACCESS_SEARCH_SCHEMA,
        prefix: PERMISSIONS_PARAM_PREFIX,
    });
    const { page, onPageChange: setPage } = paging;
    const queryClient = useQueryClient();

    const accessMapsRef = useRef({
        original: {} as Record<number, AccessType>,
        current: {} as Record<number, AccessType>,
    });
    accessMapsRef.current.original = originalAccess;
    accessMapsRef.current.current = currentAccess;

    const hydratedRef = useRef(false);

    const {
        data: permissions,
        isPending,
        isFetching,
        error,
        isSuccess,
        refetch,
    } = $api.useQuery(
        'get',
        '/users/{user_id}/access/',
        {
            params: {
                path: { user_id: id },
                query: {
                    page: paging.page,
                    page_size: paging.pageSize,
                    search: applied.q,
                    access: applied.values.access?.[0] as AccessType | undefined,
                },
            },
        },
        { enabled: !!id, refetchOnWindowFocus: false, refetchOnReconnect: false },
    );

    const totalPages = Math.max(1, permissions?.total_pages ?? 1);

    const entities: PermissionEntity[] = useMemo(() => {
        const results = permissions?.results ?? [];
        return results.map((c: AccessEntity) => ({
            id: c.id,
            name: c.name,
            effectiveAccess: c.effective_access_type,
            teamAccess: c.team_access_type ?? 'none',
        }));
    }, [permissions?.results]);

    useLayoutEffect(() => {
        hydratedRef.current = false;
        setOriginalAccess({});
        setCurrentAccess({});
    }, [id]);

    useEffect(() => {
        if (isSuccess && permissions !== undefined) {
            hydratedRef.current = true;
        }
    }, [isSuccess, permissions]);

    const outOfRange = useInRangePage(page, setPage, {
        data: permissions,
        error,
    });

    useEffect(() => {
        if (!permissions) return;

        const results = permissions.results;
        if (!results) return;

        const prevOriginal = accessMapsRef.current.original;
        const prevCurrent = accessMapsRef.current.current;
        const nextOriginal = { ...prevOriginal };
        const nextCurrent = { ...prevCurrent };

        for (const row of results as AccessEntity[]) {
            const entityId = row.id;
            const server = row.access_type;
            const orig = prevOriginal[entityId];
            const cur = prevCurrent[entityId];
            const isRowDirty = orig !== undefined && cur !== undefined && orig !== cur;
            if (isRowDirty) {
                nextOriginal[entityId] = orig;
                nextCurrent[entityId] = cur;
            } else {
                nextOriginal[entityId] = server;
                nextCurrent[entityId] = server;
            }
        }

        setOriginalAccess(nextOriginal);
        setCurrentAccess(nextCurrent);
    }, [permissions]);

    const updateAccess = useCallback((entityId: number, accessType: AccessType) => {
        setCurrentAccess((prev) => ({
            ...prev,
            [entityId]: accessType,
        }));
    }, []);

    const isDirty = useMemo(() => {
        const keys = new Set([
            ...Object.keys(originalAccess),
            ...Object.keys(currentAccess),
        ]);
        for (const k of keys) {
            const entityId = Number(k);
            if (originalAccess[entityId] !== currentAccess[entityId]) return true;
        }
        return false;
    }, [originalAccess, currentAccess]);

    const savePermissions = useBulkSave(
        async (entityId) => {
            const { error, response } = await fetchClient.PUT(
                '/entities/{entity_id}/access/users/{user_id}/',
                {
                    params: { path: { user_id: id, entity_id: Number(entityId) } },
                    body: {
                        access_type: accessMapsRef.current.current[Number(entityId)]!,
                    },
                },
            );
            if (error) throw { response, error };
        },
        'Permissions updated successfully',
        {
            onSuccess: ({ done }) => {
                const current = accessMapsRef.current.current;
                setOriginalAccess((prev) => ({
                    ...prev,
                    ...Object.fromEntries(
                        done.map((entityId) => [entityId, current[Number(entityId)]!]),
                    ),
                }));
            },
            onSettled: () =>
                queryClient.invalidateQueries({ queryKey: queryKeys.access.users(id) }),
        },
    );

    const save = () => {
        const changed = Object.keys(currentAccess).filter(
            (entityId) =>
                currentAccess[Number(entityId)] !== originalAccess[Number(entityId)],
        );
        savePermissions.mutate(changed);
    };

    const emptyMessage =
        applied.q || applied.values.access
            ? 'No entities found matching your search'
            : 'No entities available';

    const columns = useMemo<DataTableColumnDef<PermissionEntity>[]>(
        () => [
            {
                accessorKey: 'id',
                header: 'ID',
                meta: { label: 'ID' },
                cell: ({ row }) => (
                    <span className='text-muted-foreground'>{row.original.id}</span>
                ),
                size: 60,
            },
            {
                accessorKey: 'name',
                header: 'Entity',
                meta: { label: 'Entity' },
                cell: ({ row }) => (
                    <span className='font-medium'>{row.original.name}</span>
                ),
                size: 200,
            },
            {
                accessorKey: 'effectiveAccess',
                header: 'Effective access',
                meta: { label: 'Effective access' },
                cell: ({ row }) => {
                    const { effectiveAccess } = row.original;
                    return (
                        <Badge
                            variant={
                                effectiveAccess === 'none' ? 'outline' : 'secondary'
                            }
                        >
                            {ACCESS_OPTIONS.find((o) => o.value === effectiveAccess)
                                ?.label ?? effectiveAccess}
                        </Badge>
                    );
                },
            },
            {
                accessorKey: 'teamAccess',
                header: 'Through teams',
                meta: { label: 'Through teams' },
                cell: ({ row }) => (
                    <span className='text-muted-foreground text-sm'>
                        {row.original.teamAccess === 'none'
                            ? '-'
                            : ACCESS_OPTIONS.find(
                                  (o) => o.value === row.original.teamAccess,
                              )?.label}
                    </span>
                ),
            },
            {
                id: 'access',
                header: 'Direct access',
                meta: { label: 'Direct access' },
                enableHiding: false,
                cell: ({ row }) => {
                    const entity = row.original;
                    const value = currentAccess[entity.id] ?? 'none';
                    const isDisabled = savePermissions.isPending || !!readOnly;
                    return (
                        <div onClick={(e) => e.stopPropagation()}>
                            <Select
                                items={ACCESS_OPTIONS}
                                value={value}
                                onValueChange={(v) =>
                                    v !== null &&
                                    updateAccess(entity.id, v as AccessType)
                                }
                                disabled={isDisabled}
                            >
                                <SelectTrigger className='w-[140px]'>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {ACCESS_OPTIONS.map((option) => (
                                        <SelectItem
                                            key={option.value}
                                            value={option.value}
                                        >
                                            {option.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    );
                },
                size: 160,
            },
        ],
        [currentAccess, updateAccess, readOnly, savePermissions.isPending],
    );

    const table = useServerTable({
        ...paging,
        data: entities,
        columns,
        pageCount: totalPages,
        rowCount: permissions?.count,
        getRowId: (row) => String(row.id),
    });

    if ((isPending && !hydratedRef.current) || outOfRange) {
        return (
            <div className='flex items-center justify-center min-h-[200px] text-foreground'>
                <Spinner className='size-10' />
            </div>
        );
    }

    if (error) {
        return (
            <SectionLoadError
                title="Couldn't load permissions"
                error={error}
                onRetry={() => void refetch()}
                retrying={isFetching}
            />
        );
    }

    return (
        <>
            {!readOnly && (
                <SettingsHeaderActionsPortal>
                    <SettingsSaveButton
                        isDirty={isDirty}
                        saving={savePermissions.isPending}
                        onSave={save}
                    />
                </SettingsHeaderActionsPortal>
            )}
            <DataTable
                table={table}
                density='compact'
                emptyMessage={emptyMessage}
                showPagination={(permissions?.count ?? 0) > 0 || isFetching}
                paginationDisabled={!!readOnly}
                isLoading={hydratedRef.current && isFetching && !permissions}
                toolbarEnd={<DataTableViewOptions table={table} />}
            >
                <SearchInput
                    schema={EFFECTIVE_ACCESS_SEARCH_SCHEMA}
                    value={applied}
                    onApply={applySearch}
                    placeholder='Search entities...'
                    disabled={!!readOnly}
                />
            </DataTable>
        </>
    );
}
