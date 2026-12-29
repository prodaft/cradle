import type { components } from '@services/openapi/schema';

export type ReportTemplateSummary = components['schemas']['ReportTemplateSummary'];
export type ReportTemplateDetail = components['schemas']['ReportTemplateDetail'];
export type ReportTemplateSource = ReportTemplateSummary['source'];

export const REPORT_TEMPLATE_SOURCE_LABELS = {
    builtin: 'Built-in',
    system: 'System',
    custom: 'Custom',
} satisfies Record<ReportTemplateSource, string>;

export const REPORT_TEMPLATE_SOURCE_HINTS = {
    builtin: 'The default template, configured on the server.',
    system: 'Installed on the server; read-only here.',
    custom: 'Managed here by admins.',
} satisfies Record<ReportTemplateSource, string>;

export function reportTemplatePath(id: string): string {
    return `/manage/report-templates/${encodeURIComponent(id)}`;
}
