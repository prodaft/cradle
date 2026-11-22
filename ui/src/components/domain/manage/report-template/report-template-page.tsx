import {
    SettingsHeaderActionsProvider,
    SettingsHeaderActionsTarget,
} from '@/components/base/settings-header-actions/settings-header-actions';
import { Badge } from '@/components/custom/badge';
import NotFound from '@/components/feedback/not-found';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CardContent } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
import CreateReportTemplateDialog from './create-report-template-dialog';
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
        isError,
    } = $api.useQuery(
        'get',
        '/reports/templates/{template_id}/',
        { params: { path: { template_id: templateId } } },
        {
            enabled: !!templateId,
            retry: false,
            refetchOnWindowFocus: false,
            meta: { showErrorToast: false, suppressNotification: true },
        },
    );
    useDockPanelTab({
        title: isError ? 'Not found' : `Manage: ${template?.name ?? 'Report template'}`,
        icon: isError ? 'not-found' : 'manage-report-templates',
    });

    const makeDefault = useMakeDefaultReportTemplate();

    const changeTab = (id: string) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...search, tab: id } as any,
            replace: true,
        });
    };

    if (isLoading) {
        return (
            <div className='flex h-full items-center justify-center'>
                <Spinner className='size-8' />
            </div>
        );
    }
    if (isError || !template) {
        return (
            <NotFound message='The report template you are looking for does not exist.' />
        );
    }

    return (
        <SettingsHeaderActionsProvider>
            <div className='w-full h-full'>
                <main
                    data-layout='fixed'
                    className='px-4 pt-4 pb-6 flex grow flex-col overflow-hidden @7xl/content:mx-auto @7xl/content:w-full @7xl/content:max-w-7xl'
                >
                    <div className='flex flex-wrap items-end justify-between gap-2'>
                        <div className='space-y-1 min-w-0'>
                            <div className='flex items-center gap-2'>
                                <h2 className='text-2xl font-bold tracking-tight truncate'>
                                    {template.name}
                                </h2>
                                <Badge
                                    variant={
                                        template.editable ? 'secondary' : 'outline'
                                    }
                                >
                                    {REPORT_TEMPLATE_SOURCE_LABELS[template.source]}
                                </Badge>
                                {template.is_default && <Badge>Default</Badge>}
                            </div>
                            <p className='text-muted-foreground'>
                                {template.description ||
                                    'Branding for HTML and PDF reports'}
                            </p>
                        </div>
                        <div className='flex items-center gap-2'>
                            {!template.is_default && (
                                <Button
                                    variant='outline'
                                    size='sm'
                                    disabled={makeDefault.isPending}
                                    onClick={() => makeDefault.mutate(template.id)}
                                >
                                    <StarIcon weight='bold' data-icon='inline-start' />
                                    Make default
                                </Button>
                            )}
                            <Button
                                variant='outline'
                                size='sm'
                                onClick={() => setDuplicateOpen(true)}
                            >
                                <CopyIcon weight='bold' data-icon='inline-start' />
                                Duplicate
                            </Button>
                            <SettingsHeaderActionsTarget />
                        </div>
                    </div>
                    <div className='flex flex-1 flex-col space-y-2 overflow-hidden mt-4'>
                        <Tabs value={tab} onValueChange={changeTab}>
                            <TabsList className='flex-nowrap overflow-x-auto overflow-y-hidden w-full md:w-fit min-w-0 justify-start md:justify-center [&>button]:shrink-0 [&>button]:flex-none'>
                                {TABS.map((item) => {
                                    const Icon = item.icon;
                                    return (
                                        <TabsTrigger key={item.id} value={item.id}>
                                            <Icon />
                                            {item.label}
                                        </TabsTrigger>
                                    );
                                })}
                            </TabsList>
                        </Tabs>
                        <div className='flex w-full overflow-y-hidden p-1'>
                            <div className='flex flex-1 flex-col'>
                                <ScrollArea className='faded-bottom h-full w-full pb-12'>
                                    <CardContent className='px-0 flex flex-col gap-6'>
                                        {!template.editable && (
                                            <Alert>
                                                <InfoIcon weight='bold' />
                                                <AlertTitle>
                                                    Read-only template
                                                </AlertTitle>
                                                <AlertDescription>
                                                    {
                                                        REPORT_TEMPLATE_SOURCE_HINTS[
                                                            template.source
                                                        ]
                                                    }{' '}
                                                    Duplicate it to make an editable
                                                    copy.
                                                </AlertDescription>
                                            </Alert>
                                        )}
                                        {/* Stays mounted so unsaved edits survive tab changes; keyed so
                                            they never carry over to another template. */}
                                        <ReportTemplateForm
                                            key={template.id}
                                            template={template}
                                            section={tab}
                                        />
                                        {tab === 'assets' && (
                                            <ReportTemplateAssets template={template} />
                                        )}
                                        {tab === 'preview' && (
                                            <ReportTemplatePreview
                                                templateId={template.id}
                                            />
                                        )}
                                    </CardContent>
                                </ScrollArea>
                            </div>
                        </div>
                    </div>
                </main>
            </div>
            <CreateReportTemplateDialog
                open={duplicateOpen}
                onOpenChange={setDuplicateOpen}
                copyFrom={template}
                onCreated={(created) =>
                    router.navigate({ to: reportTemplatePath(created.id) as any })
                }
            />
        </SettingsHeaderActionsProvider>
    );
}
