import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { $api } from '@services/openapi/client';
import { useParams } from '@tanstack/react-router';
import EnrichmentSettingsForm from './enrichment-settings-form';

export default function EnrichmentSettingsPage() {
    const params = useParams({ strict: false });
    const enricherType = (params as any).id as string;

    const {
        data: enricher,
        isLoading,
        isError,
    } = $api.useQuery(
        'get',
        '/enrichers/{enricher_type}/',
        { params: { path: { enricher_type: enricherType } } },
        { retry: false },
    );

    const displayName = enricher?.display_name;
    useDockPanelTab({
        title: isError
            ? 'Not found'
            : displayName
              ? `Manage: ${displayName}`
              : 'Manage',
        icon: isError ? 'not-found' : 'manage-enrichment',
    });

    if (isLoading) {
        return (
            <div className='flex h-full w-full items-center justify-center'>
                <Spinner className='size-8' />
            </div>
        );
    }

    if (isError || !enricher) {
        return <NotFound message='The enricher you are looking for does not exist.' />;
    }

    return (
        <SettingsPageLayout
            title={displayName}
            description={`Manage configuration for ${displayName}`}
        >
            <EnrichmentSettingsForm enricher={enricher} />
        </SettingsPageLayout>
    );
}
