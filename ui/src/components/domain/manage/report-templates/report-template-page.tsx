import { SettingsPageLayout } from '@/components/base/settings-page-layout/settings-page-layout';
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
import {
    useParams,
    useRouter,
    useRouterState,
    useSearch,
} from '@tanstack/react-router';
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

const TABS = [
    { id: 'branding', label: 'Branding', icon: TextTIcon },
    { id: 'typography', label: 'Typography & CSS', icon: TextAaIcon },
    { id: 'assets', label: 'Images & Fonts', icon: ImageIcon },
    { id: 'preview', label: 'Preview', icon: EyeIcon },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function ReportTemplatePage() {
    const params = useParams({ strict: false });
    const templateId = (params as any).id as string;
    const router = useRouter();
    const location = useRouterState({ select: (state) => state.location });
    const search = useSearch({ strict: false }) as { tab?: string };
    const tab: TabId = TABS.some((t) => t.id === search.tab)
        ? (search.tab as TabId)
        : 'branding';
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

    const changeTab = (id: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...search, tab: id } as any,
            replace: true,
        });
    };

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
                tabs={TABS}
                tab={tab}
                onTabChange={changeTab}
                contentClassName='gap-6'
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
                {/* Stays mounted so unsaved edits survive tab changes; keyed so
                    they never carry over to another template. */}
                <ReportTemplateForm
                    key={template.id}
                    template={template}
                    section={tab}
                    onSectionChange={changeTab}
                />
                {tab === 'assets' && <ReportTemplateAssets template={template} />}
                {tab === 'preview' && (
                    <ReportTemplatePreview templateId={template.id} />
                )}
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
