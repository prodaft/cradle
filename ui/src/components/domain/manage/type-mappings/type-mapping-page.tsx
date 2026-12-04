import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Spinner } from '@/components/ui/spinner';
import { $api } from '@services/openapi/client';
import { useParams } from '@tanstack/react-router';
import TypeMappingsEditor from './type-mappings-editor';

export default function TypeMappingPage() {
    const params = useParams({ strict: false });
    const className = (params as any).id as string;

    const { data: typesPage, isLoading } = $api.useQuery('get', '/mappings/', {
        params: { query: { page_size: 200 } },
    });
    const mappingType = typesPage?.results.find(
        (type) => type.class_name === className,
    );
    const notFound = !isLoading && !mappingType;

    useDockPanelTab({
        title: notFound
            ? 'Not found'
            : mappingType
              ? `Manage: ${mappingType.name}`
              : 'Manage',
        icon: notFound ? 'not-found' : 'manage-type-mappings',
    });

    if (isLoading) {
        return (
            <div className='flex h-full w-full items-center justify-center'>
                <Spinner className='size-8' />
            </div>
        );
    }

    if (!mappingType) {
        return (
            <NotFound message='The mapping type you are looking for does not exist.' />
        );
    }

    return <TypeMappingsEditor id={mappingType.class_name} name={mappingType.name} />;
}
