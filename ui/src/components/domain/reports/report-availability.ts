import type { components } from '@services/openapi/schema';
import { toast } from 'sonner';

type ReportDetail = components['schemas']['ReportDetail'];

/** Why a report has no file to open: still rendering, failed, or missing. */
export function reportUnavailableMessage(report: ReportDetail): string {
    const name = report.title ? `"${report.title}"` : 'the report';
    if (report.status === 'working') {
        return `Still generating ${name}. Try again in a moment.`;
    }
    if (report.status === 'error') {
        return report.error_message || `Could not generate ${name}.`;
    }
    return `The file for ${name} is not available.`;
}

export function toastReportUnavailable(report: ReportDetail) {
    const message = reportUnavailableMessage(report);
    if (report.status === 'working') toast.info(message);
    else toast.error(message);
}
