import {
    SettingsPageLayout,
    SettingsSection,
} from '@/components/base/settings-page-layout/settings-page-layout';
import { Badge } from '@/components/custom/badge';
import LoadError from '@/components/feedback/load-error';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import PageBarButton from '@/components/layout/page-bar-button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';
import { isLoadFailure } from '@/lib/api';
import {
    CopyIcon,
    EyeIcon,
    ImageIcon,
    InfoIcon,
    StarIcon,
    TextAaIcon,
    TextTIcon,
} from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { useParams, useRouter, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import CreateReportTemplateDialog from './dialogs/create-report-template-dialog';
import ReportTemplateAssets from './report-template-assets';
import ReportTemplateForm from './report-template-form';
import {
    REPORT_TEMPLATE_SOURCE_HINTS,
    REPORT_TEMPLATE_SOURCE_LABELS,
    reportTemplatePath,
} from './report-template-options';
import ReportTemplatePreview from './report-template-preview';
import { useMakeDefaultReportTemplate } from './use-make-default-report-template';

// Branding and Typography & CSS are sections of the form.
const SECTIONS = [
    { id: 'branding', label: 'Branding', icon: TextTIcon },
    { id: 'typography', label: 'Typography & CSS', icon: TextAaIcon },
    { id: 'assets', label: 'Images & Fonts', icon: ImageIcon },
    { id: 'preview', label: 'Preview', icon: EyeIcon },
] as const;

export default function ReportTemplatePage() {
    const params = useParams({ strict: false });
    const templateId = (params as any).id as string;
    const router = useRouter();
    const search = useSearch({ strict: false }) as { tab?: string };
    const [duplicateOpen, setDuplicateOpen] = useState(false);

    const {
        data: template,
        isLoading,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useQuery(
        'get',
        '/reports/templates/{template_id}/',
        { params: { path: { template_id: templateId } } },
        {
            enabled: !!templateId,
            refetchOnWindowFocus: false,
            meta: { showErrorToast: false, suppressNotification: true },
        },
    );
    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, template);
    useDockPanelTab(
        { title: template?.name ?? '', icon: 'manage-report-templates' },
        !failed,
    );

    const makeDefault = useMakeDefaultReportTemplate();

    if (failed) {
        return (
            <LoadError
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
                notFoundMessage='The report template you are looking for does not exist.'
            />
        );
    }
    if (isLoading) {
        return (
            <div className='flex h-full items-center justify-center'>
                <Spinner className='size-8' />
            </div>
        );
    }
    if (!template) {
        return (
            <NotFound message='The report template you are looking for does not exist.' />
        );
    }

    return (
        <>
            <SettingsPageLayout
                heading={
                    <div className='flex items-center gap-2'>
                        <h2 className='text-2xl font-bold tracking-tight truncate'>
                            {template.name}
                        </h2>
                        <Badge variant={template.editable ? 'secondary' : 'outline'}>
                            {REPORT_TEMPLATE_SOURCE_LABELS[template.source]}
                        </Badge>
                        {template.is_default && <Badge>Default</Badge>}
                    </div>
                }
                description={
                    template.description || 'Branding for HTML and PDF reports'
                }
                actions={
                    <>
                        {!template.is_default && (
                            <PageBarButton
                                label='Make default'
                                disabled={makeDefault.isPending}
                                onClick={() => makeDefault.mutate(template.id)}
                            >
                                <StarIcon weight='bold' />
                            </PageBarButton>
                        )}
                        <PageBarButton
                            label='Duplicate'
                            onClick={() => setDuplicateOpen(true)}
                        >
                            <CopyIcon weight='bold' />
                        </PageBarButton>
                    </>
                }
                sections={SECTIONS}
                initialSection={search.tab}
            >
                {!template.editable && (
                    <Alert role='note'>
                        <InfoIcon weight='bold' />
                        <AlertTitle>Read-only template</AlertTitle>
                        <AlertDescription>
                            {REPORT_TEMPLATE_SOURCE_HINTS[template.source]} Duplicate it
                            to make an editable copy.
                        </AlertDescription>
                    </Alert>
                )}
                {/* Keyed so unsaved edits never carry over to another template. */}
                <ReportTemplateForm key={template.id} template={template} />
                <SettingsSection
                    id='assets'
                    title='Images & Fonts'
                    description='Logo, images, fonts and stylesheet files the report uses'
                >
                    <ReportTemplateAssets template={template} />
                </SettingsSection>
                <SettingsSection
                    id='preview'
                    title='Preview'
                    description='A sample PDF report with the last saved version of this template'
                >
                    <ReportTemplatePreview templateId={template.id} />
                </SettingsSection>
            </SettingsPageLayout>
            <CreateReportTemplateDialog
                open={duplicateOpen}
                onOpenChange={setDuplicateOpen}
                copyFrom={template}
                onCreated={(created) =>
                    router.navigate({ to: reportTemplatePath(created.id) as any })
                }
            />
        </>
    );
}
