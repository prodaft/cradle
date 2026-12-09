import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
import LoadError from '@/components/feedback/load-error';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { isLoadFailure } from '@/lib/api';
import { $api } from '@services/openapi/client';
import { useParams } from '@tanstack/react-router';
import EnrichmentSettingsForm from './enrichment-settings-form';

export default function EnrichmentSettingsPage() {
    const params = useParams({ strict: false });
    const enricherType = (params as any).id as string;

    const {
        data: enricher,
        isLoading,
        error,
        refetch,
        isFetching,
    } = $api.useQuery('get', '/enrichers/{enricher_type}/', {
        params: { path: { enricher_type: enricherType } },
    });

    const displayName = enricher?.display_name;
    const failed = isLoadFailure(error, enricher);
    useDockPanelTab({ title: displayName || '', icon: 'manage-enrichment' }, !failed);

    if (isLoading) {
        return (
            <div className='flex h-full w-full items-center justify-center'>
                <Spinner className='size-8' />
            </div>
        );
    }

    if (failed) {
        return (
            <LoadError
                error={error}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The enricher you are looking for does not exist.'
            />
        );
    }

    if (!enricher) {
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
