import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { FILE_DASHBOARD_SUBTYPE } from '@/utils/dashboard';
import { SparkleIcon } from '@phosphor-icons/react';
import type { components } from '@services/openapi/schema';
import { useLoaderData, useParams, useSearch } from '@tanstack/react-router';
import { FileText, FolderOpen, History, Share2 } from 'lucide-react';
import EnrichmentList from '../enrichment/enrichment-list';
import FileDashboard from '../files/file-dashboard';
import FilesList from '../files/files-list';
import HistoryTable from '../history/history-table';
import NotesList from '../notes/notes-list';
import DashboardLayout from './dashboard-layout';
import Relations from './relations';

type EntryResponse = components['schemas']['EntryResponse'];

const DASHBOARD_ITEMS = [
    { id: 'notes', label: 'Notes', icon: FileText },
    { id: 'relations', label: 'Relations', icon: Share2 },
    { id: 'files', label: 'Files', icon: FolderOpen },
    { id: 'enrichment', label: 'Enrichment', icon: SparkleIcon },
    { id: 'history', label: 'History', icon: History },
];

export default function Dashboard() {
    const { subtype } = useParams({ strict: false }) as { subtype?: string };
    return subtype === FILE_DASHBOARD_SUBTYPE ? <FileDashboard /> : <EntryDashboard />;
}

function EntryDashboard() {
    const { entry } = useLoaderData({
        from: '/_authenticated/dashboards/$subtype/$name',
    }) as { entry: EntryResponse };
    useDockPanelTab({
        title: entry?.name ? `Dashboard: ${entry.name}` : 'Dashboard',
        icon: 'dashboard',
    });
    const search = useSearch({
        from: '/_authenticated/dashboards/$subtype/$name',
    }) as { tab?: string };
    const tab = search.tab ?? DASHBOARD_ITEMS[0]?.id ?? 'notes';

    if (!entry) {
        return null;
    }

    return (
        <DashboardLayout
            prefix={entry.type ? (entry.subtype ?? entry.type) : undefined}
            title={entry.name}
            description={entry.description}
            tabs={DASHBOARD_ITEMS}
            tab={tab}
            resetScrollKey={entry}
        >
            {entry.id && (
                <>
                    {tab === 'notes' && (
                        <NotesList hidePageHeader linkedToEntryId={entry.id} />
                    )}
                    {tab === 'relations' && <Relations obj={entry} />}
                    {tab === 'files' && (
                        <FilesList hidePageHeader scope={{ linked_to: entry.id }} />
                    )}
                    {tab === 'enrichment' && (
                        <EnrichmentList hidePageHeader entryId={entry.id} />
                    )}
                    {tab === 'history' && (
                        <HistoryTable contentType='entry' objectId={String(entry.id)} />
                    )}
                </>
            )}
        </DashboardLayout>
    );
}
