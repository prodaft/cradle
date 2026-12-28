import Dashboard from '@/components/domain/dashboard/dashboard';
import KnowledgeGraphSearch from '@/components/domain/graph/knowledge-graph-search';
import LoadError from '@/components/feedback/load-error';
import NotFound from '@/components/feedback/not-found';
import RouteError from '@/components/feedback/route-error';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { canOpenManagePath } from '@/lib/auth';
import { FILE_DASHBOARD_SUBTYPE } from '@/lib/dashboard';
import { fetchClient } from '@services/openapi/client';
import {
    createRootRoute,
    createRoute,
    lazyRouteComponent,
    notFound,
    Outlet,
    redirect,
    useMatch,
    useRouter,
    type ErrorComponentProps,
} from '@tanstack/react-router';

import { validateSearchSchema as dashboardSearch } from '@/components/domain/dashboard/dashboard-search-schema';
import { validateSearchSchema as digestSearch } from '@/components/domain/digests/digest-detail-search-schema';
import { validateSearchSchema as digestsValidateSearchSchema } from '@/components/domain/digests/digests-list-search-schema';
import { validateSearchSchema as enrichmentValidateSearchSchema } from '@/components/domain/enrichment/enrichment-list-search-schema';
import { validateSearchSchema as enrichmentResultSearch } from '@/components/domain/enrichment/enrichment-results-search-schema';
import { validateSearchSchema as filesValidateSearchSchema } from '@/components/domain/files/files-list-search-schema';
import { validateSearchSchema as entitiesSearch } from '@/components/domain/manage/entities/entities-list-search-schema';
import { validateSearchSchema as entitySettingsSearch } from '@/components/domain/manage/entities/entity-settings-search-schema';
import { validateSearchSchema as entryClassSettingsSearch } from '@/components/domain/manage/entry-classes/entry-class-settings-search-schema';
import { validateSearchSchema as entryClassesSearch } from '@/components/domain/manage/entry-classes/entry-classes-list-search-schema';
import { validateSearchSchema as teamSettingsSearch } from '@/components/domain/manage/teams/team-settings-search-schema';
import { validateSearchSchema as teamsSearch } from '@/components/domain/manage/teams/teams-list-search-schema';
import { validateSearchSchema as userSettingsSearch } from '@/components/domain/manage/users/user-settings-search-schema';
import { validateSearchSchema as usersSearch } from '@/components/domain/manage/users/users-list-search-schema';
import { noteSearchSchema } from '@/components/domain/notes/note-search-schema';
import { validateSearchSchema as notesValidateSearchSchema } from '@/components/domain/notes/notes-list-search-schema';
import { validateSearchSchema as reportsValidateSearchSchema } from '@/components/domain/reports/reports-list-search-schema';
import { validateSearchSchema as accountSettingsSearch } from '@/components/domain/user/account-settings-search-schema';
import { freeTextTableSearch, tabSearch } from '@/lib/search-query/url-state';

const AccountSettings = lazyRouteComponent(
    () => import('@/components/domain/user/account-settings-page'),
);
const DigestsList = lazyRouteComponent(
    () => import('@/components/domain/digests/digests-list'),
);
const DigestDetail = lazyRouteComponent(
    () => import('@/components/domain/digests/digest-detail'),
);
const EnrichmentList = lazyRouteComponent(
    () => import('@/components/domain/enrichment/enrichment-list'),
);
const EnrichmentResults = lazyRouteComponent(
    () => import('@/components/domain/enrichment/enrichment-results'),
);
const FilesList = lazyRouteComponent(
    () => import('@/components/domain/files/files-list'),
);
const GraphExplorer = lazyRouteComponent(
    () => import('@/components/domain/graph/graph-explorer'),
);
const HomePage = lazyRouteComponent(() => import('@/components/domain/home/home-page'));
const NotesList = lazyRouteComponent(
    () => import('@/components/domain/notes/notes-list'),
);
const NoteViewer = lazyRouteComponent(
    () => import('@/components/domain/notes/note-viewer'),
);
const ReportsList = lazyRouteComponent(
    () => import('@/components/domain/reports/reports-list'),
);

const ManageEnrichmentList = lazyRouteComponent(
    () => import('@/components/domain/manage/enrichment/manage-enrichment-list'),
);
const EnrichmentSettingsPage = lazyRouteComponent(
    () => import('@/components/domain/manage/enrichment/enrichment-settings-page'),
);
const EntitiesList = lazyRouteComponent(
    () => import('@/components/domain/manage/entities/entities-list'),
);
const EntitySettingsPage = lazyRouteComponent(
    () => import('@/components/domain/manage/entities/entity-settings-page'),
);
const EntryClassesList = lazyRouteComponent(
    () => import('@/components/domain/manage/entry-classes/entry-classes-list'),
);
const EntryClassSettingsPage = lazyRouteComponent(
    () => import('@/components/domain/manage/entry-classes/entry-class-settings-page'),
);
const ManageSettingsPage = lazyRouteComponent(
    () => import('@/components/domain/manage/settings/manage-settings-page'),
);
const ReportTemplatesList = lazyRouteComponent(
    () => import('@/components/domain/manage/report-templates/report-templates-list'),
);
const ReportTemplatePage = lazyRouteComponent(
    () => import('@/components/domain/manage/report-templates/report-template-page'),
);
const TypeMappingsList = lazyRouteComponent(
    () => import('@/components/domain/manage/type-mappings/type-mappings-list'),
);
const TypeMappingPage = lazyRouteComponent(
    () => import('@/components/domain/manage/type-mappings/type-mapping-page'),
);
const TeamsList = lazyRouteComponent(
    () => import('@/components/domain/manage/teams/teams-list'),
);
const TeamSettingsPage = lazyRouteComponent(
    () => import('@/components/domain/manage/teams/team-settings-page'),
);
const UsersList = lazyRouteComponent(
    () => import('@/components/domain/manage/users/users-list'),
);
const UserSettingsPage = lazyRouteComponent(
    () => import('@/components/domain/manage/users/user-settings-page'),
);

const rootRoute = createRootRoute({
    component: Outlet,
});

const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    beforeLoad: () => {
        throw redirect({ to: '/home', replace: true });
    },
});

const authenticatedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '_authenticated',
    component: Outlet,
});

const homeRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'home',
    component: HomePage,
});

const notesRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'notes',
    validateSearch: notesValidateSearchSchema,
});

const notesIndexRoute = createRoute({
    getParentRoute: () => notesRoute,
    path: '/',
    component: NotesList,
});

const noteRoute = createRoute({
    getParentRoute: () => notesRoute,
    path: '$id',
    validateSearch: noteSearchSchema,
    component: NoteViewer,
});

const reportsRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'reports',
    validateSearch: reportsValidateSearchSchema,
    component: ReportsList,
});

const filesRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'files',
    validateSearch: filesValidateSearchSchema,
    component: FilesList,
});

const digestDataRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'digest-data',
});

const digestDataIndexRoute = createRoute({
    getParentRoute: () => digestDataRoute,
    path: '/',
    validateSearch: digestsValidateSearchSchema,
    component: DigestsList,
});

const digestDetailRoute = createRoute({
    getParentRoute: () => digestDataRoute,
    path: '$id',
    validateSearch: digestSearch,
    component: DigestDetail,
});

const settingsRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'settings',
    validateSearch: accountSettingsSearch,
    component: () => <AccountSettings target='me' />,
});

/** A failed entry lookup gets a retry; an error while showing the dashboard is a page error. */
function DashboardError(props: ErrorComponentProps) {
    const router = useRouter();
    const loadFailed = useMatch({
        strict: false,
        select: (match) => match.status === 'error',
    });
    if (!loadFailed) {
        return <RouteError {...props} />;
    }
    return (
        <LoadError
            error={props.error}
            onRetry={() => void router.invalidate()}
            notFoundMessage='The entry you are looking for does not exist.'
        />
    );
}

function KnowledgeGraphPage() {
    useDockPanelTab({ title: 'Knowledge graph', icon: 'knowledge-graph' });
    return <GraphExplorer GraphSearchComponent={KnowledgeGraphSearch} />;
}

const knowledgeGraphRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'knowledge-graph',
    component: KnowledgeGraphPage,
});

const enrichmentRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'enrichment',
});

const enrichmentIndexRoute = createRoute({
    getParentRoute: () => enrichmentRoute,
    path: '/',
    validateSearch: enrichmentValidateSearchSchema,
    component: EnrichmentList,
});

const enrichmentResultRoute = createRoute({
    getParentRoute: () => enrichmentRoute,
    path: '$id',
    validateSearch: enrichmentResultSearch,
    component: EnrichmentResults,
});

const dashboardRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'dashboards/$subtype/$name',
    validateSearch: dashboardSearch,
    gcTime: 1000 * 60 * 5,
    staleTime: Infinity,
    notFoundComponent: () => (
        <NotFound message='The entry you are looking for does not exist.' />
    ),
    loader: async ({ params }) => {
        const { subtype, name } = params;

        if (!subtype || !name) {
            throw notFound();
        }
        if (subtype === FILE_DASHBOARD_SUBTYPE) {
            return { entry: null };
        }

        const { data, error, response } = await fetchClient.GET('/query/', {
            params: {
                query: {
                    subtype: [subtype],
                    name_exact: [name],
                },
            },
        });
        if (error) {
            throw { response, error };
        }
        if (data.count !== 1) {
            throw notFound();
        }
        return { entry: data.results[0]! };
    },
    errorComponent: DashboardError,
    component: Dashboard,
});

const manageRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: 'manage',
    component: Outlet,
});

const manageIndexRoute = createRoute({
    getParentRoute: () => manageRoute,
    path: '/',
    beforeLoad: () => {
        throw redirect({
            to: '/manage/entry-classes',
            replace: true,
        });
    },
});

const manageAuthRoute = createRoute({
    getParentRoute: () => manageRoute,
    id: '_manage-auth',
    beforeLoad: ({ location }) => {
        if (!canOpenManagePath(location.pathname)) throw notFound();
    },
    component: Outlet,
});

const usersRoute = createRoute({
    getParentRoute: () => manageAuthRoute,
    path: 'users',
    component: Outlet,
});

const usersIndexRoute = createRoute({
    getParentRoute: () => usersRoute,
    path: '/',
    validateSearch: usersSearch,
    component: UsersList,
});

const userRoute = createRoute({
    getParentRoute: () => usersRoute,
    path: '$id',
    validateSearch: userSettingsSearch,
    component: UserSettingsPage,
});

const entitiesRoute = createRoute({
    getParentRoute: () => manageAuthRoute,
    path: 'entities',
    component: Outlet,
});

const entitiesIndexRoute = createRoute({
    getParentRoute: () => entitiesRoute,
    path: '/',
    validateSearch: entitiesSearch,
    component: EntitiesList,
});

const entityRoute = createRoute({
    getParentRoute: () => entitiesRoute,
    path: '$id',
    validateSearch: entitySettingsSearch,
    component: EntitySettingsPage,
});

const teamsRoute = createRoute({
    getParentRoute: () => manageAuthRoute,
    path: 'teams',
    component: Outlet,
});

const teamsIndexRoute = createRoute({
    getParentRoute: () => teamsRoute,
    path: '/',
    validateSearch: teamsSearch,
    component: TeamsList,
});

const teamRoute = createRoute({
    getParentRoute: () => teamsRoute,
    path: '$id',
    validateSearch: teamSettingsSearch,
    component: TeamSettingsPage,
});

const entryClassesRoute = createRoute({
    getParentRoute: () => manageAuthRoute,
    path: 'entry-classes',
    component: Outlet,
});

const entryClassesIndexRoute = createRoute({
    getParentRoute: () => entryClassesRoute,
    path: '/',
    validateSearch: entryClassesSearch,
    component: EntryClassesList,
});

const entryClassRoute = createRoute({
    getParentRoute: () => entryClassesRoute,
    path: '$id',
    validateSearch: entryClassSettingsSearch,
    component: EntryClassSettingsPage,
});

const typeMappingsRoute = createRoute({
    getParentRoute: () => manageAuthRoute,
    path: 'type-mappings',
    component: Outlet,
});

const typeMappingsIndexRoute = createRoute({
    getParentRoute: () => typeMappingsRoute,
    path: '/',
    validateSearch: freeTextTableSearch,
    component: TypeMappingsList,
});

const typeMappingRoute = createRoute({
    getParentRoute: () => typeMappingsRoute,
    path: '$id',
    component: TypeMappingPage,
});

const manageSettingsRoute = createRoute({
    getParentRoute: () => manageAuthRoute,
    path: 'settings',
    validateSearch: tabSearch,
    component: ManageSettingsPage,
});

const reportTemplatesRoute = createRoute({
    getParentRoute: () => manageAuthRoute,
    path: 'report-templates',
    component: Outlet,
});

const reportTemplatesIndexRoute = createRoute({
    getParentRoute: () => reportTemplatesRoute,
    path: '/',
    validateSearch: freeTextTableSearch,
    component: ReportTemplatesList,
});

const reportTemplateRoute = createRoute({
    getParentRoute: () => reportTemplatesRoute,
    path: '$id',
    validateSearch: tabSearch,
    component: ReportTemplatePage,
});

const adminEnrichmentRoute = createRoute({
    getParentRoute: () => manageAuthRoute,
    path: 'enrichment',
    component: Outlet,
});

const adminEnrichmentIndexRoute = createRoute({
    getParentRoute: () => adminEnrichmentRoute,
    path: '/',
    validateSearch: freeTextTableSearch,
    component: ManageEnrichmentList,
});

const adminEnricherRoute = createRoute({
    getParentRoute: () => adminEnrichmentRoute,
    path: '$id',
    component: EnrichmentSettingsPage,
});

const notFoundRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: '$',
    component: NotFound,
});

export const panelRouteTree = rootRoute.addChildren([
    indexRoute,
    authenticatedRoute.addChildren([
        homeRoute,
        notesRoute.addChildren([notesIndexRoute, noteRoute]),
        reportsRoute,
        filesRoute,
        digestDataRoute.addChildren([digestDataIndexRoute, digestDetailRoute]),
        settingsRoute,
        knowledgeGraphRoute,
        enrichmentRoute.addChildren([enrichmentIndexRoute, enrichmentResultRoute]),
        dashboardRoute,
        manageRoute.addChildren([
            manageIndexRoute,
            manageAuthRoute.addChildren([
                usersRoute.addChildren([usersIndexRoute, userRoute]),
                entitiesRoute.addChildren([entitiesIndexRoute, entityRoute]),
                teamsRoute.addChildren([teamsIndexRoute, teamRoute]),
                entryClassesRoute.addChildren([
                    entryClassesIndexRoute,
                    entryClassRoute,
                ]),
                typeMappingsRoute.addChildren([
                    typeMappingsIndexRoute,
                    typeMappingRoute,
                ]),
                manageSettingsRoute,
                reportTemplatesRoute.addChildren([
                    reportTemplatesIndexRoute,
                    reportTemplateRoute,
                ]),
                adminEnrichmentRoute.addChildren([
                    adminEnrichmentIndexRoute,
                    adminEnricherRoute,
                ]),
            ]),
        ]),
        notFoundRoute,
    ]),
]);
