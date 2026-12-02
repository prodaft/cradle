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
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { queryKeys } from '@/hooks/query';
import { usePageRowSelection } from '@/hooks/use-page-row-selection';
import { useSearchParamPaging } from '@/hooks/use-search-param-paging';
import { useServerTable } from '@/hooks/use-server-table';
import { type DataTableColumnDef } from '@/lib/data-table';
import { FREE_TEXT_SCHEMA, type SearchState } from '@/lib/search-query/search-schema';
import {
    CopyIcon,
    EyeIcon,
    PencilIcon,
    StarIcon,
    TrashIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import CreateReportTemplateDialog from './create-report-template-dialog';
import {
    REPORT_TEMPLATE_SOURCE_HINTS,
    REPORT_TEMPLATE_SOURCE_LABELS,
    type ReportTemplateSummary,
    reportTemplatePath,
} from './report-template-options';
import { useMakeDefaultReportTemplate } from './use-make-default-report-template';

export default function ReportTemplatesList() {
    useDockPanelTab({
        title: 'Manage: Report templates',
        icon: 'manage-report-templates',
    });
    const router = useRouter();
    const queryClient = useQueryClient();
    const pathname = useRouterState({ select: (state) => state.location.pathname });
    const search = useSearch({ strict: false }) as any;
    const page = Number(search?.templates_page ?? 1) || 1;
    const pageSize = Number(search?.templates_pagesize ?? 20) || 20;
    const applied = ((search?.templates_search ?? '') as string).trim();
    const { goToPage, changePageSize } = useSearchParamPaging('templates');

    const [createOpen, setCreateOpen] = useState(false);
    const [copyFrom, setCopyFrom] = useState<ReportTemplateSummary | null>(null);
    const [pendingDelete, setPendingDelete] = useState<ReportTemplateSummary[]>([]);
    const { rowSelection, setRowSelection, clearSelection } = usePageRowSelection([
        page,
        pageSize,
        applied,
    ]);

    const { data: templatesPage, isPending } = $api.useQuery(
        'get',
        '/reports/templates/',
        {
            params: {
                query: {
                    page,
                    page_size: pageSize,
                    ...(applied ? { search: applied } : {}),
                },
            },
        },
        { refetchOnWindowFocus: false },
    );
    const rows = useMemo(() => templatesPage?.results ?? [], [templatesPage]);
    const selected = useMemo(
        () => rows.filter((row) => rowSelection[row.id]),
        [rows, rowSelection],
    );

    const openTemplate = useCallback(
        (id: string) => router.navigate({ to: reportTemplatePath(id) as any }),
        [router],
    );

    const { mutate: makeDefault } = useMakeDefaultReportTemplate();

    const deleteTemplates = useMutation({
        mutationFn: async (ids: string[]) => {
            await Promise.all(
                ids.map(async (id) => {
                    const { error, response } = await fetchClient.DELETE(
                        '/reports/templates/{template_id}/',
                        { params: { path: { template_id: id } } },
                    );
                    if (error) throw { response, error };
                }),
            );
        },
        onSuccess: (_, ids) => {
            if (page > 1 && ids.length >= rows.length) goToPage(page - 1);
            toast.success(
                ids.length === 1
                    ? 'Report template deleted'
                    : `${ids.length} report templates deleted`,
            );
        },
        onSettled: (_, __, ids) => {
            setRowSelection((prev) => {
                const next = { ...prev };
                for (const id of ids) delete next[id];
                return next;
            });
            for (const queryKey of [
                queryKeys.reportTemplates.list(),
                queryKeys.reportTemplates.details(),
            ]) {
                queryClient.invalidateQueries({ queryKey });
            }
        },
    });

    const duplicate = useCallback((template: ReportTemplateSummary) => {
        setCopyFrom(template);
        setCreateOpen(true);
    }, []);

    const columns = useMemo<DataTableColumnDef<ReportTemplateSummary>[]>(
        () => [
            selectColumn<ReportTemplateSummary>(),
            {
                accessorKey: 'name',
                id: 'name',
                meta: { label: 'Template' },
                header: ({ column }) => (
                    <DataTableColumnHeader column={column} label='Template' />
                ),
                cell: ({ row }) => (
                    <div className='flex flex-col gap-0.5 min-w-0'>
                        <div className='flex items-center gap-2'>
                            <span className='font-medium truncate'>
                                {row.original.name}
                            </span>
                            {row.original.is_default && (
                                <Badge size='sm'>Default</Badge>
                            )}
                        </div>
                        {row.original.description && (
                            <span className='text-xs text-muted-foreground truncate'>
                                {row.original.description}
                            </span>
                        )}
                    </div>
                ),
            },
            {
                accessorKey: 'source',
                id: 'source',
                meta: { label: 'Source' },
                size: 40,
                header: 'Source',
                cell: ({ row }) => (
                    <TooltipHint
                        label={REPORT_TEMPLATE_SOURCE_HINTS[row.original.source]}
                    >
                        <Badge
                            variant={row.original.editable ? 'secondary' : 'outline'}
                        >
                            {REPORT_TEMPLATE_SOURCE_LABELS[row.original.source]}
                        </Badge>
                    </TooltipHint>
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
                            <DropdownMenuItem onClick={() => openTemplate(item.id)}>
                                {item.editable ? (
                                    <PencilIcon weight='bold' />
                                ) : (
                                    <EyeIcon weight='bold' />
                                )}
                                {item.editable ? 'Edit' : 'View'}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => duplicate(item)}>
                                <CopyIcon weight='bold' />
                                Duplicate
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                disabled={item.is_default}
                                onClick={() => makeDefault(item.id)}
                            >
                                <StarIcon weight='bold' />
                                Make default
                            </DropdownMenuItem>
                            {item.editable && (
                                <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                        variant='destructive'
                                        onClick={() => setPendingDelete([item])}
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
        [openTemplate, duplicate, makeDefault],
    );

    const table = useServerTable({
        data: rows,
        columns,
        getRowId: (row) => row.id,
        state: { rowSelection },
        onRowSelectionChange: setRowSelection,
        page,
        pageSize,
        onPageChange: goToPage,
        onPageSizeChange: changePageSize,
        enableRowSelection: (row) => row.original.editable,
        pageCount: Math.max(1, templatesPage?.total_pages ?? 1),
        rowCount: templatesPage?.count,
    });

    const searchState = useMemo<SearchState>(
        () => ({ q: applied || undefined, values: {}, dates: {} }),
        [applied],
    );

    return (
        <div className='w-full h-full'>
            <div className='w-full h-full flex flex-col space-y-4'>
                <PageHeader
                    title='Report Templates'
                    description='Branding applied to HTML and PDF reports'
                    actions={
                        <Button
                            onClick={() => {
                                setCopyFrom(null);
                                setCreateOpen(true);
                            }}
                        >
                            <Plus />
                            New Template
                        </Button>
                    }
                />
                <div className='px-4 flex-1 flex flex-col'>
                    <DataTable
                        table={table}
                        isLoading={isPending}
                        onRowClick={(item) => openTemplate(item.id)}
                        getRowHref={(item) => reportTemplatePath(item.id)}
                        emptyMessage={
                            applied
                                ? 'No report templates match your search'
                                : 'No report templates.'
                        }
                    >
                        <SearchInput
                            schema={FREE_TEXT_SCHEMA}
                            value={searchState}
                            onApply={(state) =>
                                router.navigate({
                                    to: pathname as any,
                                    search: ((prev: any) => ({
                                        ...prev,
                                        templates_page: 1,
                                        templates_search: state.q || undefined,
                                    })) as any,
                                    replace: true,
                                })
                            }
                            placeholder='Search templates...'
                        />
                    </DataTable>
                </div>
            </div>
            <CreateReportTemplateDialog
                open={createOpen}
                onOpenChange={setCreateOpen}
                copyFrom={copyFrom}
                onCreated={(template) => openTemplate(template.id)}
            />
            <ActionBar
                open={selected.length > 0}
                onOpenChange={(open) => {
                    if (!open) clearSelection();
                }}
            >
                <ActionBarSelection>
                    {selected.length} template{selected.length !== 1 ? 's' : ''}{' '}
                    selected
                </ActionBarSelection>
                <ActionBarSeparator />
                <ActionBarGroup>
                    <ActionBarItem
                        onClick={() => setPendingDelete(selected)}
                        disabled={deleteTemplates.isPending}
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
                open={pendingDelete.length > 0}
                onOpenChange={(open) => {
                    if (!open) setPendingDelete([]);
                }}
                title={
                    pendingDelete.length > 1
                        ? `Delete ${pendingDelete.length} report templates?`
                        : 'Delete report template?'
                }
                description={
                    <>
                        {pendingDelete.length > 1
                            ? `${pendingDelete.length} templates will be deleted with their images and fonts`
                            : `"${pendingDelete[0]?.name}" will be deleted with its images and fonts`}
                        . Existing reports keep their files; regenerating one uses the
                        default template
                        {pendingDelete.some((t) => t.is_default)
                            ? ', which goes back to the built-in one'
                            : ''}
                        .
                    </>
                }
                onConfirm={() => {
                    if (pendingDelete.length > 0)
                        deleteTemplates.mutate(pendingDelete.map((t) => t.id));
                }}
            />
        </div>
    );
}
