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

import { ENTITY_USERS_PARAM_PREFIX } from './entity-settings-search-schema';

type AccessUser = components['schemas']['AccessUser'];
type AccessLevel = (typeof ACCESS_OPTIONS)[number]['value'];

interface EntityPermissionsFormProps {
    entityId: number;
}

interface EntityUserRow {
    userId: string;
    shortId: string;
    username: string;
    effectiveAccess: AccessLevel;
    teams: AccessUser['teams'];
}

export default function EntityPermissionsForm({
    entityId,
}: EntityPermissionsFormProps) {
    const queryClient = useQueryClient();
    const [originalAccess, setOriginalAccess] = useState<Record<string, AccessLevel>>(
        {},
    );
    const [currentAccess, setCurrentAccess] = useState<Record<string, AccessLevel>>({});
    const { applied, applySearch, ...paging } = useUrlPagedSearch({
        schema: EFFECTIVE_ACCESS_SEARCH_SCHEMA,
        prefix: ENTITY_USERS_PARAM_PREFIX,
    });
    const { onPageChange: setPage } = paging;

    const accessMapsRef = useRef({
        original: {} as Record<string, AccessLevel>,
        current: {} as Record<string, AccessLevel>,
    });
    accessMapsRef.current.original = originalAccess;
    accessMapsRef.current.current = currentAccess;

    const hydratedRef = useRef(false);

    const {
        data: entityAccess,
        isPending,
        isFetching,
        error,
        isSuccess,
        refetch,
    } = $api.useQuery(
        'get',
        '/entities/{entity_id}/access/users/',
        {
            params: {
                path: { entity_id: entityId },
                query: {
                    page: paging.page,
                    page_size: paging.pageSize,
                    search: applied.q,
                    access: applied.values.access?.[0] as AccessLevel | undefined,
                },
            },
        },
        {
            enabled: !!entityId,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
            placeholderData: (previous, previousQuery) =>
                (
                    previousQuery?.queryKey[2] as
                        { params: { path: { entity_id: number } } } | undefined
                )?.params.path.entity_id === entityId
                    ? previous
                    : undefined,
        },
    );

    const totalPages = Math.max(1, entityAccess?.total_pages ?? 1);

    const userRows: EntityUserRow[] = useMemo(() => {
        const results = entityAccess?.results ?? [];
        return results
            .filter(
                (
                    access,
                ): access is AccessUser & { user: NonNullable<AccessUser['user']> } =>
                    Boolean(access.user?.id),
            )
            .map((access) => {
                const userId = access.user.id as string;
                return {
                    userId,
                    shortId: userId.slice(0, 8),
                    username: access.user.username ?? '',
                    effectiveAccess: access.effective_access_type,
                    teams: access.teams,
                };
            });
    }, [entityAccess?.results]);

    useLayoutEffect(() => {
        hydratedRef.current = false;
        setOriginalAccess({});
        setCurrentAccess({});
    }, [entityId]);

    useEffect(() => {
        if (isSuccess && entityAccess !== undefined) {
            hydratedRef.current = true;
        }
    }, [isSuccess, entityAccess]);

    const outOfRange = useInRangePage(paging.page, setPage, {
        data: entityAccess,
        error,
    });

    useEffect(() => {
        if (!entityAccess) return;

        const results = entityAccess.results;
        if (!results) return;

        const prevOriginal = accessMapsRef.current.original;
        const prevCurrent = accessMapsRef.current.current;
        const nextOriginal = { ...prevOriginal };
        const nextCurrent = { ...prevCurrent };

        for (const access of results as AccessUser[]) {
            const userId = access.user?.id;
            if (!userId) continue;
            const server = access.access_type;
            const orig = prevOriginal[userId];
            const cur = prevCurrent[userId];
            const isRowDirty = orig !== undefined && cur !== undefined && orig !== cur;
            if (isRowDirty) {
                nextOriginal[userId] = orig;
                nextCurrent[userId] = cur;
            } else {
                nextOriginal[userId] = server;
                nextCurrent[userId] = server;
            }
        }

        setOriginalAccess(nextOriginal);
        setCurrentAccess(nextCurrent);
    }, [entityAccess]);

    const updateAccess = useCallback((userId: string, access: AccessLevel) => {
        setCurrentAccess((prev) => ({
            ...prev,
            [userId]: access,
        }));
    }, []);

    const isDirty = useMemo(() => {
        const keys = new Set([
            ...Object.keys(originalAccess),
            ...Object.keys(currentAccess),
        ]);
        for (const userId of keys) {
            if (originalAccess[userId] !== currentAccess[userId]) return true;
        }
        return false;
    }, [originalAccess, currentAccess]);

    const saveAccess = useBulkSave(
        async (userId) => {
            const { error, response } = await fetchClient.PUT(
                '/entities/{entity_id}/access/users/{user_id}/',
                {
                    params: { path: { user_id: userId, entity_id: entityId } },
                    body: { access_type: accessMapsRef.current.current[userId]! },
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
                        done.map((userId) => [userId, current[userId]!]),
                    ),
                }));
            },
            onSettled: () =>
                queryClient.invalidateQueries({
                    queryKey: queryKeys.access.entityUsers(entityId),
                }),
        },
    );

    const save = () => {
        const changed = Object.keys(currentAccess).filter(
            (userId) => currentAccess[userId] !== originalAccess[userId],
        );
        saveAccess.mutate(changed);
    };

    const emptyMessage =
        applied.q || applied.values.access
            ? 'No users found matching your search'
            : 'No users available';

    const columns = useMemo<DataTableColumnDef<EntityUserRow>[]>(
        () => [
            {
                accessorKey: 'shortId',
                header: 'ID',
                meta: { label: 'ID' },
                cell: ({ row }) => (
                    <span className='text-muted-foreground'>
                        {row.original.shortId}
                    </span>
                ),
                size: 60,
            },
            {
                accessorKey: 'username',
                header: 'User',
                meta: { label: 'User' },
                cell: ({ row }) => (
                    <span className='font-medium'>{row.original.username}</span>
                ),
                size: 200,
            },
            {
                accessorKey: 'effectiveAccess',
                header: 'Effective access',
                meta: { label: 'Effective access' },
                cell: ({ row }) => {
                    const { effectiveAccess, teams } = row.original;
                    const label =
                        ACCESS_OPTIONS.find((o) => o.value === effectiveAccess)
                            ?.label ?? effectiveAccess;
                    return (
                        <div className='flex flex-wrap items-center gap-1.5 text-sm'>
                            <Badge
                                variant={
                                    effectiveAccess === 'none' ? 'outline' : 'secondary'
                                }
                            >
                                {label}
                            </Badge>
                            {teams.map((team) => (
                                <span key={team.id} className='text-muted-foreground'>
                                    via {team.name} (
                                    {ACCESS_OPTIONS.find(
                                        (o) => o.value === team.access_type,
                                    )?.label ?? team.access_type}
                                    )
                                </span>
                            ))}
                        </div>
                    );
                },
            },
            {
                id: 'access',
                header: 'Direct access',
                meta: { label: 'Direct access' },
                enableHiding: false,
                cell: ({ row }) => {
                    const { userId } = row.original;
                    const value = currentAccess[userId] ?? 'none';
                    return (
                        <div onClick={(e) => e.stopPropagation()}>
                            <Select
                                items={ACCESS_OPTIONS}
                                value={value}
                                onValueChange={(v) =>
                                    v !== null && updateAccess(userId, v as AccessLevel)
                                }
                                disabled={saveAccess.isPending}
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
        [currentAccess, updateAccess, saveAccess.isPending],
    );

    const table = useServerTable({
        ...paging,
        data: userRows,
        columns,
        pageCount: totalPages,
        rowCount: entityAccess?.count,
        getRowId: (row) => row.userId,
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
            <SettingsHeaderActionsPortal>
                <SettingsSaveButton
                    isDirty={isDirty}
                    saving={saveAccess.isPending}
                    onSave={save}
                />
            </SettingsHeaderActionsPortal>
            <DataTable
                table={table}
                density='compact'
                emptyMessage={emptyMessage}
                showPagination={(entityAccess?.count ?? 0) > 0 || isFetching}
                toolbarEnd={<DataTableViewOptions table={table} />}
            >
                <SearchInput
                    schema={EFFECTIVE_ACCESS_SEARCH_SCHEMA}
                    value={applied}
                    onApply={applySearch}
                    placeholder='Search users...'
                />
            </DataTable>
        </>
    );
}
