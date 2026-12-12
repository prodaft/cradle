import { Spinner } from '@/components/ui/spinner';
import { queryKeys } from '@/hooks/query';
import { parseQueryError } from '@/lib/api';
import { fetchClient } from '@services/openapi/client';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

/** A sample PDF report rendered with the template, shown in the browser's PDF viewer. */
export default function ReportTemplatePreview({ templateId }: { templateId: string }) {
    const {
        data: pdf,
        isPending,
        error,
    } = useQuery({
        queryKey: [...queryKeys.reportTemplates.previews(), templateId],
        queryFn: async () => {
            const { data, error, response } = await fetchClient.GET(
                '/reports/templates/{template_id}/preview/',
                { params: { path: { template_id: templateId } }, parseAs: 'blob' },
            );
            if (error) throw { response, error };
            return data as Blob;
        },
        refetchOnWindowFocus: false,
    });

    const url = useMemo(() => (pdf ? URL.createObjectURL(pdf) : undefined), [pdf]);
    useEffect(
        () => () => {
            if (url) URL.revokeObjectURL(url);
        },
        [url],
    );

    if (isPending) {
        return (
            <div className='flex h-64 items-center justify-center'>
                <Spinner className='size-8' />
            </div>
        );
    }
    if (error || !url) {
        return (
            <div className='text-sm text-muted-foreground'>
                The preview could not be rendered
                {error ? `: ${parseQueryError(error).detail}` : '.'}
            </div>
        );
    }
    return (
        <div className='flex flex-col gap-2'>
            <p className='text-sm text-muted-foreground'>
                A sample PDF report with the last saved version of this template.
            </p>
            <iframe
                title='Report template preview'
                src={url}
                className='h-[75vh] w-full rounded-md border bg-neutral-200'
            />
        </div>
    );
}
