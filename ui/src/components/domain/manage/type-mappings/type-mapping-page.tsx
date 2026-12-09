import LoadError from '@/components/feedback/load-error';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { isLoadFailure } from '@/lib/api';
import { $api } from '@services/openapi/client';
import { useParams } from '@tanstack/react-router';
import TypeMappingsEditor from './type-mappings-editor';

export default function TypeMappingPage() {
    const params = useParams({ strict: false });
    const className = (params as any).id as string;

    const {
        data: typesPage,
        isLoading,
        error,
        refetch,
        isFetching,
    } = $api.useQuery('get', '/mappings/', {
        params: { query: { page_size: 200 } },
    });
    const mappingType = typesPage?.results.find(
        (type) => type.class_name === className,
    );
    const failed = isLoadFailure(error, typesPage);
    const notFound = !isLoading && !mappingType;

    useDockPanelTab(
        {
            title: notFound ? 'Not found' : (mappingType?.name ?? ''),
            icon: notFound ? 'not-found' : 'manage-type-mappings',
        },
        !failed,
    );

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
                notFoundMessage='The mapping type you are looking for does not exist.'
            />
        );
    }

    if (!mappingType) {
        return (
            <NotFound message='The mapping type you are looking for does not exist.' />
        );
    }

    return <TypeMappingsEditor id={mappingType.class_name} name={mappingType.name} />;
}
