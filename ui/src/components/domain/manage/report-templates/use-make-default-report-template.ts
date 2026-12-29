import { invalidate, queryKeys } from '@/hooks/query';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';

/** Makes a report template the default; the mutation variable is the template ID. */
export function useMakeDefaultReportTemplate() {
    return useMutation({
        mutationFn: async (templateId: string) => {
            const { error, response } = await fetchClient.POST(
                '/reports/templates/{template_id}/default/',
                { params: { path: { template_id: templateId } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            invalidateQueries: invalidate(
                queryKeys.reportTemplates.list(),
                queryKeys.reportTemplates.details(),
            ),
            successMessage: 'Default report template changed',
        },
    });
}
