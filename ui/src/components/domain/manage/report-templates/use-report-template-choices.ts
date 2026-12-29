import { $api } from '@services/openapi/client';
import type { ReportTemplateSummary } from './report-template-options';

const NO_TEMPLATES: ReportTemplateSummary[] = [];

/**
 * Report templates to choose from in a select: one page of the largest size the API allows,
 * so every template on any realistic install. Fetched only while ``enabled``.
 */
export function useReportTemplateChoices(enabled = true) {
    const { data, isPending } = $api.useQuery(
        'get',
        '/reports/templates/',
        { params: { query: { page: 1, page_size: 200 } } },
        {
            enabled,
            refetchOnWindowFocus: false,
            meta: { showErrorToast: false, suppressNotification: true },
        },
    );
    return { templates: data?.results ?? NO_TEMPLATES, isPending };
}
