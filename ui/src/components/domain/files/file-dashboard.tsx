import PageLoader from '@/components/base/page-loader/page-loader';
import { Badge } from '@/components/custom/badge';
import { DataTable } from '@/components/custom/data-table/data-table';
import { TooltipHint } from '@/components/custom/tooltip';
import LoadError from '@/components/feedback/load-error';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Button } from '@/components/ui/button';
import { usePaging } from '@/hooks/use-paged-search';
import { useServerTable } from '@/hooks/use-server-table';
import { isLoadFailure } from '@/lib/api';
import { createDashboardLink, FILE_DASHBOARD_SUBTYPE } from '@/lib/dashboard';
import { type DataTableColumnDef } from '@/lib/data-table';
import { formatFileSize } from '@/lib/files';
import { formatDateTime } from '@/lib/utils';
import { DownloadSimpleIcon } from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useParams, useRouter, useSearch } from '@tanstack/react-router';
import { FileText, Share2 } from 'lucide-react';
import { useEffect } from 'react';
import { toast } from 'sonner';
import DashboardLayout from '../dashboard/dashboard-layout';
import NotesList from '../notes/notes-list';
import { useFileDownload } from './use-file-download';

type LinkedEntry = components['schemas']['OptimizedEntryResponse'];

const FILE_DASHBOARD_TABS = [
    { id: 'notes', label: 'Notes', icon: FileText },
    { id: 'entries', label: 'Entries', icon: Share2 },
];

const EMPTY_ENTRIES: LinkedEntry[] = [];

const LINKED_ENTRY_COLUMNS: DataTableColumnDef<LinkedEntry>[] = [
    {
        accessorKey: 'subtype',
        id: 'type',
        header: 'Class',
        cell: ({ row }) => (
            <Badge
                variant={row.original.color ? 'default' : 'secondary'}
                style={
                    row.original.color
                        ? { backgroundColor: row.original.color }
                        : undefined
                }
            >
                {row.original.subtype}
            </Badge>
        ),
    },
    {
        accessorKey: 'name',
        id: 'name',
        header: 'Name',
        cell: ({ row }) => (
            <span className='truncate block max-w-[300px]'>{row.original.name}</span>
        ),
    },
];

/**
 * File dashboard: the entry dashboard layout for a file, with the notes holding it (or a copy)
 * and the entries linked through them.
 */
export default function FileDashboard() {
    const { name } = useParams({ strict: false }) as { name?: string };
    const id = name?.slice(0, 36);
    const router = useRouter();
    const search = useSearch({ strict: false }) as { tab?: string };
    const tab =
        FILE_DASHBOARD_TABS.find((item) => item.id === search.tab)?.id ?? 'notes';

    const {
        data: file,
        isLoading,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useQuery(
        'get',
        '/files/{file_id}/',
        { params: { path: { file_id: id ?? '' } } },
        { enabled: !!id },
    );

    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, file);
    useDockPanelTab(
        {
            title: file?.name ?? '',
            icon: 'dashboard',
        },
        !failed && (isLoading || !!file),
    );

    const download = useFileDownload();

    const entriesPaging = usePaging(10);
    const { onPageChange: setEntriesPage } = entriesPaging;
    useEffect(() => {
        setEntriesPage(1);
    }, [id, setEntriesPage]);
    const { data: entriesPage, isPending: entriesPending } = $api.useQuery(
        'get',
        '/files/{file_id}/entries/',
        {
            params: {
                path: { file_id: id ?? '' },
                query: {
                    page: entriesPaging.page,
                    page_size: entriesPaging.pageSize,
                },
            },
        },
        { enabled: !!file?.id && tab === 'entries' },
    );

    const entriesTable = useServerTable({
        ...entriesPaging,
        data: entriesPage?.results ?? EMPTY_ENTRIES,
        columns: LINKED_ENTRY_COLUMNS,
        getRowId: (row, index) => String(row.id ?? index),
        pageCount: Math.max(1, entriesPage?.total_pages ?? 1),
        rowCount: entriesPage?.count,
    });

    const copyToClipboard = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            toast.success('Copied to clipboard');
        } catch {
            // Silently fail - user can try again
        }
    };

    if (failed) {
        return (
            <LoadError
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The file you are looking for does not exist.'
            />
        );
    }

    if (isLoading) {
        return <PageLoader fill='container' />;
    }

    if (!file?.id) {
        return <NotFound message='The file you are looking for does not exist.' />;
    }

    const fileId = file.id;
    const details = [
        file.mime_type,
        file.size != null ? formatFileSize(file.size) : null,
        file.created_at ? `Uploaded ${formatDateTime(file.created_at)}` : null,
    ].filter(Boolean);
    const hashes = [
        { label: 'MD5', value: file.md5 },
        { label: 'SHA1', value: file.sha1 },
        { label: 'SHA256', value: file.sha256 },
    ].filter((hash): hash is { label: string; value: string } => !!hash.value);

    return (
        <DashboardLayout
            tag={FILE_DASHBOARD_SUBTYPE}
            title={file.name || 'Unnamed file'}
            description={
                <>
                    <p>{details.join(' · ')}</p>
                    {hashes.map(({ label, value }) => (
                        <p key={label} className='text-muted-foreground mt-1'>
                            {label}{' '}
                            <TooltipHint label='Click to copy'>
                                <span
                                    className='font-mono break-all cursor-pointer hover:bg-muted px-1 rounded'
                                    onClick={() => copyToClipboard(value)}
                                >
                                    {value}
                                </span>
                            </TooltipHint>
                        </p>
                    ))}
                </>
            }
            actions={
                <Button
                    variant='outline'
                    size='sm'
                    onClick={() => download.mutate(fileId)}
                    disabled={download.isPending}
                >
                    <DownloadSimpleIcon weight='bold' />
                    Download
                </Button>
            }
            tabs={FILE_DASHBOARD_TABS}
            tab={tab}
            resetScrollKey={fileId}
        >
            {tab === 'notes' && <NotesList hidePageHeader fileId={fileId} />}
            {tab === 'entries' && (
                <DataTable
                    table={entriesTable}
                    isLoading={entriesPending}
                    onRowClick={(entry) =>
                        router.navigate({ to: createDashboardLink(entry) as any })
                    }
                    getRowHref={createDashboardLink}
                    emptyMessage='No entries are linked to this file.'
                />
            )}
        </DashboardLayout>
    );
}
