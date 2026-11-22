import PageHeader from '@/components/base/page-header';
import { AlertDialogAction } from '@/components/custom/alert-dialog';
import { Badge } from '@/components/custom/badge';
import { DataTable } from '@/components/custom/data-table/data-table';
import { DataTableColumnHeader } from '@/components/custom/data-table/data-table-column-header';
import { DataTableRowActions } from '@/components/custom/data-table/data-table-row-actions';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { invalidate, queryKeys } from '@/hooks/query';
import { type DataTableColumnDef, dataTableFeatures } from '@/lib/data-table';
import {
    CopyIcon,
    EyeIcon,
    PencilIcon,
    StarIcon,
    TrashIcon,
} from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useTable } from '@tanstack/react-table';
import { Plus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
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
    const [createOpen, setCreateOpen] = useState(false);
    const [copyFrom, setCopyFrom] = useState<ReportTemplateSummary | null>(null);
    const [pendingDelete, setPendingDelete] = useState<ReportTemplateSummary | null>(
        null,
    );

    const { data: templates, isPending } = $api.useQuery(
        'get',
        '/reports/templates/',
        undefined,
        { refetchOnWindowFocus: false },
    );
    const rows = useMemo(() => templates ?? [], [templates]);

    const openTemplate = useCallback(
        (id: string) => router.navigate({ to: reportTemplatePath(id) as any }),
        [router],
    );

    const { mutate: makeDefault } = useMakeDefaultReportTemplate();

    const deleteTemplate = useMutation({
        mutationFn: async (id: string) => {
            const { error, response } = await fetchClient.DELETE(
                '/reports/templates/{template_id}/',
                { params: { path: { template_id: id } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            invalidateQueries: invalidate(
                queryKeys.reportTemplates.list(),
                queryKeys.reportTemplates.details(),
            ),
            successMessage: 'Report template deleted',
        },
    });

    const duplicate = useCallback((template: ReportTemplateSummary) => {
        setCopyFrom(template);
        setCreateOpen(true);
    }, []);

    const columns = useMemo<DataTableColumnDef<ReportTemplateSummary>[]>(
        () => [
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
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                <Badge
                                    variant={
                                        row.original.editable ? 'secondary' : 'outline'
                                    }
                                />
                            }
                        >
                            {REPORT_TEMPLATE_SOURCE_LABELS[row.original.source]}
                        </TooltipTrigger>
                        <TooltipContent>
                            {REPORT_TEMPLATE_SOURCE_HINTS[row.original.source]}
                        </TooltipContent>
                    </Tooltip>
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
                                        onClick={() => setPendingDelete(item)}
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

    const table = useTable({
        features: dataTableFeatures,
        data: rows,
        columns,
        getRowId: (row) => row.id,
        enableSorting: false,
        manualPagination: true,
        pageCount: 1,
        rowCount: rows.length,
        state: { pagination: { pageIndex: 0, pageSize: Math.max(rows.length, 1) } },
    });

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
                        showPagination={false}
                        onRowClick={(item) => openTemplate(item.id)}
                        getRowHref={(item) => reportTemplatePath(item.id)}
                        emptyMessage='No report templates.'
                    />
                </div>
            </div>
            <CreateReportTemplateDialog
                open={createOpen}
                onOpenChange={setCreateOpen}
                templates={rows}
                copyFrom={copyFrom}
                onCreated={(template) => openTemplate(template.id)}
            />
            <AlertDialog
                open={pendingDelete !== null}
                onOpenChange={(open) => {
                    if (!open) setPendingDelete(null);
                }}
            >
                <AlertDialogContent className='sm:max-w-md'>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete report template?</AlertDialogTitle>
                        <AlertDialogDescription>
                            "{pendingDelete?.name}" will be deleted with its images and
                            fonts. Existing reports keep their files; regenerating one
                            uses the default template
                            {pendingDelete?.is_default
                                ? ', which goes back to the built-in one'
                                : ''}
                            .
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel variant='outline' size='sm'>
                            Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                            variant='destructive'
                            size='sm'
                            onClick={() => {
                                if (pendingDelete)
                                    deleteTemplate.mutate(pendingDelete.id);
                            }}
                        >
                            Delete
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
