import PageHeader from '@/components/base/page-header/page-header';
import { SearchInput } from '@/components/base/search-input/search-input';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableColumnHeader } from '@/components/custom/data-table/data-table-column-header';
import { DataTableRowActions } from '@/components/custom/data-table/data-table-row-actions';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useInRangePage, useUrlPagedSearch } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { type DataTableColumnDef, tableLoadError } from '@/lib/data-table';
import { FREE_TEXT_SCHEMA } from '@/lib/search-query/search-schema';
import { PencilIcon } from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useRouter } from '@tanstack/react-router';
import { useCallback, useMemo } from 'react';

type MappingTypeRow = components['schemas']['MappingSubclass'];

const mappingTypePath = (className: string) => `/manage/type-mappings/${className}`;

export default function TypeMappingsList() {
    useDockPanelTab({
        title: 'Type mappings',
        icon: 'manage-type-mappings',
    });
    const router = useRouter();
    const {
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        applied: searchState,
        applySearch,
    } = useUrlPagedSearch();
    const applied = searchState.q;

    const typesQuery = $api.useQuery('get', '/mappings/', {
        params: {
            query: {
                page,
                page_size: pageSize,
                ...(applied ? { search: applied } : {}),
            },
        },
    });
    const { data: typesPage, isPending } = typesQuery;
    const outOfRange = useInRangePage(page, onPageChange, typesQuery);
    const rows = useMemo(() => typesPage?.results ?? [], [typesPage]);

    const openEditor = useCallback(
        (className: string) =>
            router.navigate({ to: mappingTypePath(className) as any }),
        [router],
    );

    const columns = useMemo<DataTableColumnDef<MappingTypeRow>[]>(
        () => [
            {
                accessorKey: 'name',
                id: 'name',
                meta: { label: 'Mapping Type' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Mapping Type' />
                ),
                cell: ({ row }) => (
                    <div className='font-medium'>{row.original.name}</div>
                ),
            },
            {
                accessorKey: 'mapping_count',
                id: 'mapping_count',
                meta: { label: 'Mappings' },
                header: 'Mappings',
                cell: ({ row }) => (
                    <div className='text-muted-foreground'>
                        {row.original.mapping_count}
                    </div>
                ),
            },
            {
                id: 'actions',
                header: '',
                size: 40,
                minSize: 40,
                maxSize: 40,
                cell: ({ row }) => (
                    <DataTableRowActions>
                        <DropdownMenuItem
                            onClick={() => openEditor(row.original.class_name)}
                        >
                            <PencilIcon weight='bold' />
                            Edit
                        </DropdownMenuItem>
                    </DataTableRowActions>
                ),
                enableHiding: false,
            },
        ],
        [openEditor],
    );

    const table = useServerTable({
        data: rows,
        columns,
        getRowId: (row) => row.class_name,
        page,
        pageSize,
        onPageChange,
        onPageSizeChange,
        pageCount: typesPage?.total_pages ?? 1,
        rowCount: typesPage?.count,
    });

    return (
        <div className='w-full h-full'>
            <div className='w-full h-full flex flex-col space-y-4'>
                <PageHeader
                    title='Type Mappings'
                    description='How the types of external tools map to entry classes'
                />
                <div className='px-4 flex-1 flex flex-col'>
                    <div className='flex-1 space-y-4'>
                        <DataTable
                            table={table}
                            {...(outOfRange ? {} : tableLoadError(typesQuery))}
                            showViewOptions
                            isLoading={isPending || outOfRange}
                            emptyMessage={
                                applied
                                    ? 'No mapping types match your search'
                                    : 'No mapping types found'
                            }
                            onRowClick={(item) => openEditor(item.class_name)}
                            getRowHref={(item) => mappingTypePath(item.class_name)}
                        >
                            <SearchInput
                                schema={FREE_TEXT_SCHEMA}
                                value={searchState}
                                onApply={applySearch}
                                placeholder='Search mapping types...'
                            />
                        </DataTable>
                    </div>
                </div>
            </div>
        </div>
    );
}
