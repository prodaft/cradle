import { DateTime } from '@/components/base/date-time/date-time';
import { SearchInput } from '@/components/base/search-input/search-input';
import TableActionsButton from '@/components/base/table-actions-button/table-actions-button';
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
import { selectColumn } from '@/components/custom/data-table/data-table-select-column';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useAuthActions } from '@/hooks/auth/use-auth';
import { queryKeys } from '@/hooks/query';
import { useBulkAction } from '@/hooks/use-bulk-action';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { useInRangePage, useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { tableLoadError, type DataTableColumnDef } from '@/lib/data-table';
import { sortToOrderBy } from '@/lib/search-query/search-schema';
import { pluralize } from '@/lib/utils';
import { TrashIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useCallback, useMemo, useState } from 'react';

import { SESSIONS_SEARCH_SCHEMA } from './active-sessions-search-schema';

interface ActiveSessionsProps {
    userId: string;
    paramPrefix?: string;
}

const formatDeviceInfo = (deviceInfo: string | null): string => {
    if (!deviceInfo) return 'Unknown device';
    return deviceInfo.length > 50 ? deviceInfo.substring(0, 50) + '...' : deviceInfo;
};

export default function ActiveSessions({ userId, paramPrefix }: ActiveSessionsProps) {
    const {
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        applied: searchState,
        applySearch,
    } = useUrlPagedSearch({
        schema: SESSIONS_SEARCH_SCHEMA,
        prefix: paramPrefix,
        defaultPageSize: 10,
    });
    const [isRevokeOpen, setIsRevokeOpen] = useState(false);
    const [pendingRevokeIds, setPendingRevokeIds] = useState<string[]>([]);
    const { logOut } = useAuthActions();

    const listQuery = useMemo(() => {
        const { q, sort } = searchState;
        const orderBy = sortToOrderBy(sort, SESSIONS_SEARCH_SCHEMA);
        return {
            page,
            page_size: pageSize,
            ...(q ? { search: q } : {}),
            ...(orderBy ? { order_by: orderBy } : {}),
        };
    }, [searchState, page, pageSize]);
    const { rowSelection, setRowSelection, clearSelection } =
        usePageRowSelection(listQuery);

    const sessionsQuery = $api.useQuery('get', '/users/{user_id}/sessions/', {
        params: {
            path: { user_id: userId },
            query: listQuery,
        },
    });
    const { data: sessions, isPending } = sessionsQuery;
    const outOfRange = useInRangePage(page, onPageChange, sessionsQuery);
    type SessionRow = components['schemas']['UserSession'];
    const rows: SessionRow[] = useMemo(() => sessions?.results ?? [], [sessions]);

    const checkedIds = useMemo(
        () =>
            Object.keys(rowSelection)
                .filter((key) => rowSelection[key])
                .filter((id) => rows.some((row) => row.id === id)),
        [rowSelection, rows],
    );

    const revokeSessions = useBulkAction(
        async (sessionId) => {
            const { error, response } = await fetchClient.DELETE(
                '/users/{user_id}/sessions/{session_id}/',
                { params: { path: { user_id: userId, session_id: sessionId } } },
            );
            if (error) throw { response, error };
        },
        {
            success: (n) => `Successfully revoked ${pluralize(n, 'session')}`,
            partial: (done, failed) =>
                `Revoked ${pluralize(done, 'session')}, ${failed} failed`,
        },
        {
            meta: { invalidateQueries: [{ queryKey: queryKeys.users.sessions() }] },
        },
    );

    const confirmRevoke = useCallback((target: string | string[]) => {
        const list = Array.isArray(target) ? target : [target];
        setPendingRevokeIds(list);
        setIsRevokeOpen(true);
    }, []);

    const totalPages = Math.max(1, sessions?.total_pages ?? 1);

    const columns = useMemo<DataTableColumnDef<SessionRow>[]>(
        () => [
            selectColumn<SessionRow>(),
            {
                accessorKey: 'device_info',
                meta: { label: 'Device' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Device' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div className='flex items-center gap-2'>
                            <span className='text-sm'>
                                {formatDeviceInfo(item.device_info || null)}
                            </span>
                            {item.is_current && (
                                <Badge variant='default'>Current</Badge>
                            )}
                        </div>
                    );
                },
            },
            {
                accessorKey: 'ip_address',
                meta: { label: 'IP Address' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='IP Address' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <span className='text-sm text-muted-foreground'>
                            {item.ip_address || '-'}
                        </span>
                    );
                },
            },
            {
                accessorKey: 'created_at',
                meta: { label: 'Created' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Created' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <span className='text-sm text-muted-foreground'>
                            <DateTime value={item.created_at} fallback='' />
                        </span>
                    );
                },
            },
            {
                accessorKey: 'last_activity_at',
                meta: { label: 'Last Activity' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Last Activity' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <span className='text-sm text-muted-foreground'>
                            <DateTime value={item.last_activity_at} fallback='' />
                        </span>
                    );
                },
            },
            {
                accessorKey: 'expires_at',
                meta: { label: 'Expires' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Expires' />
                ),
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <span className='text-sm text-muted-foreground'>
                            <DateTime value={item.expires_at} fallback='' />
                        </span>
                    );
                },
            },
            {
                id: 'actions',
                header: '',
                cell: ({ row }) => {
                    const item = row.original;
                    return (
                        <div
                            className='w-12 text-right'
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className='flex justify-end'>
                                <TableActionsButton>
                                    <DropdownMenuItem
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            if (item.id) confirmRevoke(item.id);
                                        }}
                                        variant='destructive'
                                    >
                                        <TrashIcon weight='bold' />
                                        Revoke
                                    </DropdownMenuItem>
                                </TableActionsButton>
                            </div>
                        </div>
                    );
                },
                enableSorting: false,
            },
        ],
        [confirmRevoke],
    );

    const table = useServerTable({
        data: rows,
        columns,
        state: {
            rowSelection,
        },
        getRowId: (row, index) => row.id ?? String(index),
        onRowSelectionChange: setRowSelection,
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        enableRowSelection: true,
        pageCount: totalPages,
        rowCount: sessions?.count,
    });

    const revokeCount = pendingRevokeIds.length;
    const isCurrentSession = rows.some(
        (row) => row.is_current && pendingRevokeIds.includes(row.id || ''),
    );

    return (
        <div className='w-full space-y-4'>
            <DataTable
                table={table}
                {...(outOfRange ? {} : tableLoadError(sessionsQuery))}
                showViewOptions
                isLoading={isPending || outOfRange}
            >
                <SearchInput
                    schema={SESSIONS_SEARCH_SCHEMA}
                    value={searchState}
                    onApply={applySearch}
                    placeholder='Search device or IP... (sort:-last_activity)'
                />
            </DataTable>
            <ActionBar
                open={checkedIds.length > 0}
                onOpenChange={(open) => {
                    if (!open) clearSelection();
                }}
            >
                <ActionBarSelection>
                    {pluralize(checkedIds.length, 'session')} selected
                </ActionBarSelection>
                <ActionBarSeparator />
                <ActionBarGroup>
                    <ActionBarItem
                        onClick={(event) => {
                            event.preventDefault();
                            if (checkedIds.length > 0) confirmRevoke(checkedIds);
                        }}
                        disabled={isPending || checkedIds.length === 0}
                        className='text-destructive'
                    >
                        <TrashIcon weight='bold' />
                        Revoke
                    </ActionBarItem>
                </ActionBarGroup>
                <ActionBarSeparator />
                <ActionBarClose className='px-2 text-sm' onClick={clearSelection}>
                    Clear
                </ActionBarClose>
            </ActionBar>
            <ConfirmDialog
                open={isRevokeOpen}
                onOpenChange={setIsRevokeOpen}
                title={revokeCount === 1 ? 'Revoke Session' : 'Revoke Sessions'}
                description={
                    revokeCount === 1
                        ? isCurrentSession
                            ? 'Are you sure you want to revoke this session? This is your current session and you will be signed out immediately.'
                            : 'Are you sure you want to revoke this session? The device will be signed out and will need to sign in again.'
                        : isCurrentSession
                          ? `Are you sure you want to revoke ${revokeCount} sessions? This includes your current session, so you will be signed out immediately.`
                          : `Are you sure you want to revoke ${revokeCount} sessions? The devices will be signed out and will need to sign in again.`
                }
                confirmLabel='Revoke'
                variant='default'
                onConfirm={() => {
                    const currentId = rows.find((row) => row.is_current)?.id;
                    revokeSessions
                        .mutateAsync(pendingRevokeIds)
                        .then(({ done }) => {
                            if (currentId && done.includes(currentId)) {
                                logOut();
                                return;
                            }
                            setRowSelection((prev) => {
                                const next = { ...prev };
                                for (const id of done) delete next[id];
                                return next;
                            });
                        })
                        .catch(() => {
                            // Every revoke failed; the global mutation error handler reported it.
                        });
                }}
            />
        </div>
    );
}
