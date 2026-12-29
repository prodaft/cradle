import PageLoader from '@/components/base/page-loader/page-loader';
import { TooltipHint } from '@/components/custom/tooltip';
import NotFound from '@/components/feedback/not-found';
import RouteError from '@/components/feedback/route-error';
import { panelRouteTree } from '@/components/layout/dock-panel-route-tree';
import {
    alsoEditingLabel,
    DockPanelTabProvider,
    useDockPanelPresence,
    type DockPanelTabIcon,
} from '@/components/layout/dock-panel-tab-context';
import { Button } from '@/components/ui/button';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';
import {
    createMemoryHistory,
    createRouter,
    defaultParseSearch,
    defaultStringifySearch,
    Matches,
    RouterContextProvider,
    useLocation,
    useRouter,
    useRouterState,
    type AnyRouter,
} from '@tanstack/react-router';
import {
    DockviewReact,
    themeDark,
    themeLight,
    type DockviewApi,
    type DockviewIDisposable,
    type DockviewPanelApi,
    type DockviewReadyEvent,
    type DockviewTheme,
    type IDockviewHeaderActionsProps,
    type IDockviewPanel,
    type IDockviewPanelHeaderProps,
    type IDockviewPanelProps,
    type SerializedDockview,
} from 'dockview-react';
import debounce from 'lodash/debounce';
import {
    Archive,
    Building2,
    CircleAlert,
    CircleHelp,
    Columns2,
    Crown,
    Database,
    Feather,
    FileBarChart,
    FileCog,
    FileText,
    House,
    Layers,
    LayoutDashboard,
    Link2,
    ListMinus,
    ListX,
    Network,
    Plus,
    Settings,
    Sparkles,
    Users,
    UsersRound,
    Wrench,
    X,
    type LucideIcon,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import '@styles/dockview.css';
import 'dockview-react/dist/styles/dockview.css';

type AppRouteTabParams = {
    href: string;
    tabTitle?: string;
    tabIcon?: DockPanelTabIcon | null;
};

const DOCKVIEW_LAYOUT_STORAGE_KEY = 'cradle:dockview:layout:v1';
const DOCKVIEW_LAYOUT_PERSIST_DEBOUNCE_MS = 150;

const TAB_ICONS: Record<DockPanelTabIcon, LucideIcon> = {
    'account-settings': Settings,
    dashboard: LayoutDashboard,
    'digest-data': Database,
    enrichment: Sparkles,
    error: CircleAlert,
    'fleeting-note': Feather,
    files: Archive,
    home: House,
    manage: Crown,
    'manage-enrichment': Sparkles,
    'manage-entities': Building2,
    'manage-entry-classes': Layers,
    'manage-report-templates': FileCog,
    'manage-settings': Wrench,
    'manage-teams': UsersRound,
    'manage-type-mappings': Link2,
    'manage-users': Users,
    'knowledge-graph': Network,
    notes: FileText,
    'not-found': CircleHelp,
    reports: FileBarChart,
};

function tabIconForParams(params: AppRouteTabParams): LucideIcon | undefined {
    const icon = params.tabIcon;
    return icon ? TAB_ICONS[icon] : undefined;
}

function tabParamsForHref(href: string): AppRouteTabParams {
    return {
        href,
        tabTitle: '',
        tabIcon: null,
    };
}

function hrefOnlyTabParams(href: string): Pick<AppRouteTabParams, 'href'> {
    return { href };
}

function updatePanelParams(
    panelApi: DockviewPanelApi,
    params: Partial<AppRouteTabParams>,
): void {
    panelApi.updateParameters({
        ...panelApi.getParameters<AppRouteTabParams>(),
        ...params,
    });
}

function readStoredDockviewLayout(): SerializedDockview | null {
    let raw: string | null;
    try {
        raw = window.localStorage.getItem(DOCKVIEW_LAYOUT_STORAGE_KEY);
    } catch {
        return null;
    }

    if (!raw) {
        return null;
    }

    try {
        return JSON.parse(raw) as SerializedDockview;
    } catch {
        clearStoredDockviewLayout();
        return null;
    }
}

function clearStoredDockviewLayout(): void {
    try {
        window.localStorage.removeItem(DOCKVIEW_LAYOUT_STORAGE_KEY);
    } catch {
        /* ignore storage failures */
    }
}

function writeDockviewLayout(api: DockviewApi): void {
    try {
        window.localStorage.setItem(
            DOCKVIEW_LAYOUT_STORAGE_KEY,
            JSON.stringify(api.toJSON()),
        );
    } catch {
        /* ignore storage quota / availability failures */
    }
}

/**
 * Debounced layout persistence. Both structural changes (`onDidLayoutChange`) and per-panel URL
 * updates funnel through this one shared timer, so we never write more than once per debounce
 * window, regardless of how many sources fire. `.flush()` writes a pending layout immediately and
 * does nothing when nothing is pending.
 */
const schedulePersistDockviewLayout = debounce(
    writeDockviewLayout,
    DOCKVIEW_LAYOUT_PERSIST_DEBOUNCE_MS,
);

function restoreDockviewLayout(api: DockviewApi, router: AnyRouter): boolean {
    const layout = readStoredDockviewLayout();
    if (!layout) {
        return false;
    }

    try {
        api.fromJSON(layout, { reuseExistingPanels: false });
    } catch {
        clearStoredDockviewLayout();
        api.clear();
        return false;
    }

    const brokenPanels = api.panels.filter((panel) => {
        const href = panelHref(panel);
        return (
            typeof href !== 'string' || href.length === 0 || !isPanelHref(router, href)
        );
    });
    for (const panel of brokenPanels) {
        api.removePanel(panel);
    }

    if (api.panels.length === 0) {
        clearStoredDockviewLayout();
        api.clear();
        return false;
    }

    if (brokenPanels.length > 0) {
        writeDockviewLayout(api);
    }

    return true;
}

/** TanStack Router `location.search` is a parsed object, not a query string. */
function serializeSearch(search: unknown): string {
    if (search == null || search === false) {
        return '';
    }
    if (typeof search === 'string') {
        if (search === '') {
            return '';
        }
        return search.startsWith('?') ? search : `?${search}`;
    }
    if (typeof search === 'object' && !Array.isArray(search)) {
        return defaultStringifySearch(search as Record<string, unknown>);
    }
    return '';
}

function locationHref(loc: {
    pathname: string;
    search?: unknown;
    href?: string;
}): string {
    if (typeof loc.href === 'string' && loc.href.length > 0) {
        const h = loc.href;
        if (h.startsWith('http://') || h.startsWith('https://')) {
            try {
                const u = new URL(h);
                return `${u.pathname}${u.search}`;
            } catch {
                /* pathname + search below */
            }
        }
        if (h.startsWith('/') && !h.startsWith('//')) {
            return h;
        }
    }
    return `${loc.pathname}${serializeSearch(loc.search)}`;
}

function parseAppHref(href: string): { to: string; search?: Record<string, unknown> } {
    const q = href.indexOf('?');
    const pathname = (q === -1 ? href : href.slice(0, q)) || '/';
    const searchStr = q === -1 ? '' : href.slice(q + 1);
    if (!searchStr) {
        return { to: pathname };
    }
    return { to: pathname, search: defaultParseSearch(searchStr) };
}

/**
 * Whether `href` is an app page that belongs in a tab. Auth pages (`/login`, `/signup`, ...)
 * render outside the dock and would bounce a logged-in user to `/home`.
 */
function isPanelHref(router: AnyRouter, href: string): boolean {
    const [matchedRoutes, , foundRoute] = router.getMatchedRoutes(
        parseAppHref(href).to,
    );
    return (
        foundRoute?.id === '/' ||
        matchedRoutes.some((route) => route.id === '/_authenticated')
    );
}

function navigateToHref(router: AnyRouter, href: string, replace = true): void {
    const { to, search } = parseAppHref(href);
    void router.navigate({
        to: to as never,
        search: search as never,
        replace,
    });
}

function newTabId(): string {
    return crypto.randomUUID();
}

function panelHref(panel: IDockviewPanel | undefined): string | undefined {
    return (panel?.params as AppRouteTabParams | undefined)?.href;
}

/**
 * When a duplicate tab is created against a reference panel pointing at the same
 * href, copy its tab title/icon so the new tab doesn't flash blank until the
 * inner route mounts and (re)sets the metadata via `useDockPanelTab`.
 */
function clonedTabParamsForHref(
    href: string,
    referencePanel: IDockviewPanel | undefined,
): AppRouteTabParams {
    if (!referencePanel) {
        return tabParamsForHref(href);
    }
    const refParams = referencePanel.params as AppRouteTabParams | undefined;
    if (!refParams || refParams.href !== href) {
        return tabParamsForHref(href);
    }
    return {
        href,
        tabTitle: refParams.tabTitle ?? '',
        tabIcon: refParams.tabIcon ?? null,
    };
}

function addTabInGroup(
    api: DockviewApi,
    href: string,
    referencePanel: IDockviewPanel,
): IDockviewPanel {
    return api.addPanel({
        id: newTabId(),
        component: 'default',
        title: '',
        params: clonedTabParamsForHref(href, referencePanel),
        renderer: 'always',
        position: { direction: 'within', referencePanel: referencePanel.id },
    });
}

function reconcileDockviewWithOuterLocation(
    api: DockviewApi,
    router: AnyRouter,
    navigateOuterToPanelHref: (href: string) => void,
): void {
    const outerHref = locationHref(router.state.location);
    const activePanel = api.activePanel;
    const activeHref = panelHref(activePanel);

    if (outerHref === activeHref) {
        return;
    }

    const existing = api.panels.find((p) => panelHref(p) === outerHref);
    if (existing) {
        existing.api.setActive();
        return;
    }

    const ref = activePanel ?? api.panels[0];
    if (ref) {
        const added = addTabInGroup(api, outerHref, ref);
        added.api.setActive();
        schedulePersistDockviewLayout(api);
        return;
    }

    if (activeHref) {
        navigateOuterToPanelHref(activeHref);
    }
}

function splitPanelRight(
    api: DockviewApi,
    router: AnyRouter,
    referencePanel: IDockviewPanel,
): void {
    const href = panelHref(referencePanel) ?? locationHref(router.state.location);
    api.addPanel({
        id: newTabId(),
        component: 'default',
        title: '',
        params: clonedTabParamsForHref(href, referencePanel),
        renderer: 'always',
        position: { direction: 'right', referencePanel: referencePanel.id },
    });
}

function usePanelRuntimeState(api: DockviewPanelApi): {
    isActive: boolean;
    hasBeenVisible: boolean;
} {
    const [state, setState] = useState(() => ({
        isActive: api.isActive,
        hasBeenVisible: api.isVisible,
    }));

    useEffect(() => {
        const update = () => {
            setState((current) => {
                const next = {
                    isActive: api.isActive,
                    hasBeenVisible: current.hasBeenVisible || api.isVisible,
                };
                if (
                    current.isActive === next.isActive &&
                    current.hasBeenVisible === next.hasBeenVisible
                ) {
                    return current;
                }
                return next;
            });
        };

        update();
        const activeSub = api.onDidActiveChange(update);
        const visibilitySub = api.onDidVisibilityChange(update);
        const groupSub = api.onDidGroupChange(update);

        return () => {
            activeSub.dispose();
            visibilitySub.dispose();
            groupSub.dispose();
        };
    }, [api]);

    return state;
}

function createPanelRouter(href: string) {
    const history = createMemoryHistory({
        initialEntries: [href],
    });

    return createRouter({
        routeTree: panelRouteTree,
        history,
        defaultPreload: false,
        scrollRestoration: false,
        defaultPendingComponent: () => <PageLoader fill='container' />,
        defaultErrorComponent: RouteError,
        defaultNotFoundComponent: () => <NotFound />,
    });
}

interface PanelRouteSyncProps {
    isActive: boolean;
    containerApi: DockviewApi;
    outerRouter: AnyRouter;
    panelApi: DockviewPanelApi;
}

function PanelRouteSync({
    isActive,
    containerApi,
    outerRouter,
    panelApi,
}: PanelRouteSyncProps): null {
    const href = useRouterState({ select: (state) => locationHref(state.location) });
    const historyIndex = useRouterState({
        select: (state) => state.location.state.__TSR_index,
    });
    const syncedRef = useRef({ href, historyIndex });

    useEffect(() => {
        const currentParams = panelApi.getParameters<AppRouteTabParams>();
        if (currentParams?.href !== href && isPanelHref(outerRouter, href)) {
            updatePanelParams(panelApi, hrefOnlyTabParams(href));
            schedulePersistDockviewLayout(containerApi);
        }

        const synced = syncedRef.current;
        syncedRef.current = { href, historyIndex };
        if (isActive && locationHref(outerRouter.state.location) !== href) {
            // A replace in the panel (paging, search) replaces the browser entry too.
            const replaced =
                href !== synced.href && historyIndex === synced.historyIndex;
            navigateToHref(outerRouter, href, replaced);
        }
    }, [containerApi, href, historyIndex, isActive, outerRouter, panelApi]);

    return null;
}

const RoutePanel: React.FunctionComponent<IDockviewPanelProps<AppRouteTabParams>> = (
    props,
) => {
    const outerRouter = useRouter();
    const { isActive, hasBeenVisible } = usePanelRuntimeState(props.api);
    const href = props.params.href;
    const panelRouterRef = useRef<ReturnType<typeof createPanelRouter> | null>(null);
    if (!panelRouterRef.current) {
        panelRouterRef.current = createPanelRouter(href);
    }
    const panelRouter = panelRouterRef.current;

    useEffect(() => {
        const current = locationHref(panelRouter.state.location);
        if (current !== href) {
            navigateToHref(panelRouter, href);
        }
    }, [href, panelRouter]);

    return (
        // The scroll padding keeps a focused field clear of a sticky page bar.
        <div className='relative box-border h-full min-h-0 w-full overflow-y-auto overflow-x-hidden bg-background text-foreground has-data-sticky-page-bar:scroll-pt-14'>
            <DockPanelTabProvider
                panelApi={props.api}
                title={props.params.tabTitle ?? ''}
            >
                <RouterContextProvider router={panelRouter as AnyRouter}>
                    <PanelRouteSync
                        isActive={isActive}
                        containerApi={props.containerApi}
                        outerRouter={outerRouter}
                        panelApi={props.api}
                    />
                    {/* Background tabs (e.g. restored from the saved layout in a new
                        browser tab) mount on first show, so they don't fetch data or open
                        live-note sessions. Matches loads the panel router on mount. */}
                    {hasBeenVisible && <Matches />}
                </RouterContextProvider>
            </DockPanelTabProvider>
        </div>
    );
};

const components = {
    default: RoutePanel,
};

function AppDockviewTab(
    props: IDockviewPanelHeaderProps<AppRouteTabParams>,
): React.JSX.Element {
    const { api } = props;
    const title = props.params.tabTitle ?? '';
    const Icon = tabIconForParams(props.params);
    const presence = useDockPanelPresence(api.id);
    const presenceLabel = presence ? alsoEditingLabel(presence.names) : '';

    const middleButtonDown = useRef(false);

    const panelCount = api.group.panels.length;
    const canCloseOthers = panelCount > 1;

    const onCloseTab = useCallback(() => {
        api.close();
    }, [api]);

    const onCloseOtherTabs = useCallback(() => {
        const selfId = api.id;
        for (const p of [...api.group.panels]) {
            if (p.api.id !== selfId) {
                p.api.close();
            }
        }
    }, [api]);

    const onCloseAllTabs = useCallback(() => {
        for (const p of [...api.group.panels]) {
            p.api.close();
        }
    }, [api]);

    const onTabPointerDown = useCallback(
        (event: React.PointerEvent<HTMLDivElement>) => {
            middleButtonDown.current = event.button === 1;
        },
        [],
    );

    const onTabPointerUp = useCallback(
        (event: React.PointerEvent<HTMLDivElement>) => {
            if (middleButtonDown.current && event.button === 1) {
                middleButtonDown.current = false;
                event.preventDefault();
                api.close();
            }
        },
        [api],
    );

    const onTabPointerLeave = useCallback(() => {
        middleButtonDown.current = false;
    }, []);

    const onCloseGlyphPointerDown = useCallback((event: React.PointerEvent) => {
        event.preventDefault();
    }, []);

    return (
        <ContextMenu>
            <ContextMenuTrigger
                render={
                    <div
                        className='cradle-dockview-tab-title bg-background'
                        onPointerDown={onTabPointerDown}
                        onPointerUp={onTabPointerUp}
                        onPointerLeave={onTabPointerLeave}
                    />
                }
            >
                {Icon ? (
                    <Icon
                        className='cradle-dockview-tab-title-icon'
                        aria-hidden
                        strokeWidth={2}
                    />
                ) : null}
                <span className='cradle-dockview-tab-title-text'>{title}</span>
                {presence ? (
                    <TooltipHint label={presenceLabel} side='bottom'>
                        <span
                            role='img'
                            aria-label={presenceLabel}
                            className='size-1.5 shrink-0'
                            style={{ backgroundColor: presence.color }}
                        />
                    </TooltipHint>
                ) : null}
                <Button
                    type='button'
                    variant='ghost'
                    size='icon-xs'
                    className={cn(
                        'cradle-dockview-tab-title-close',
                        'min-h-0 min-w-0 p-0 text-inherit focus-visible:ring-0',
                    )}
                    aria-label={`Close ${title || 'tab'}`}
                    onPointerDown={onCloseGlyphPointerDown}
                    onClick={(event) => {
                        event.stopPropagation();
                        api.close();
                    }}
                >
                    <X aria-hidden strokeWidth={2.2} />
                </Button>
            </ContextMenuTrigger>
            <ContextMenuContent className={cn('w-52', 'z-[10050]')}>
                <ContextMenuItem onClick={onCloseTab}>
                    <X aria-hidden strokeWidth={2} />
                    Close
                </ContextMenuItem>
                <ContextMenuItem onClick={onCloseOtherTabs} disabled={!canCloseOthers}>
                    <ListMinus aria-hidden strokeWidth={2} />
                    Close others
                </ContextMenuItem>
                <ContextMenuItem variant='destructive' onClick={onCloseAllTabs}>
                    <ListX aria-hidden strokeWidth={2} />
                    Close all
                </ContextMenuItem>
            </ContextMenuContent>
        </ContextMenu>
    );
}

function DockviewGroupHeaderActions(props: IDockviewHeaderActionsProps) {
    const router = useRouter();
    const refPanel = props.activePanel ?? props.panels[0];
    if (!refPanel) {
        return null;
    }
    const api = props.containerApi;
    return (
        <div className='cradle-dockview-header-actions'>
            <TooltipHint label='Split right' side='bottom' contentClassName='z-[10050]'>
                <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    className='dockview-header-toolbar-btn'
                    aria-label='Split right'
                    onClick={(e) => {
                        e.stopPropagation();
                        splitPanelRight(api, router, refPanel);
                    }}
                >
                    <Columns2 strokeWidth={2} />
                </Button>
            </TooltipHint>
            <TooltipHint label='New tab' side='bottom' contentClassName='z-[10050]'>
                <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    className='dockview-header-toolbar-btn'
                    aria-label='New tab'
                    onClick={(e) => {
                        e.stopPropagation();
                        const href =
                            panelHref(refPanel) ?? locationHref(router.state.location);
                        addTabInGroup(api, href, refPanel);
                    }}
                >
                    <Plus strokeWidth={2} />
                </Button>
            </TooltipHint>
        </div>
    );
}

/** Whether the group's tab bar is the dock area's top-left one, while enabled. */
function useIsTopLeftGroup(
    { group, containerApi }: IDockviewHeaderActionsProps,
    enabled: boolean,
): boolean {
    const [isTopLeft, setIsTopLeft] = useState(false);

    useEffect(() => {
        if (!enabled) return;
        const update = () => {
            const dock = group.element.closest('.cradle-dockview');
            const groupBox = group.element.getBoundingClientRect();
            const dockBox = dock?.getBoundingClientRect();
            setIsTopLeft(
                group.api.location.type === 'grid' &&
                    dockBox !== undefined &&
                    Math.abs(groupBox.left - dockBox.left) < 1 &&
                    Math.abs(groupBox.top - dockBox.top) < 1,
            );
        };
        update();
        const subscription = containerApi.onDidLayoutChange(update);
        return () => subscription.dispose();
    }, [containerApi, enabled, group]);

    return enabled && isTopLeft;
}

/**
 * On phones the sidebar is an off-canvas sheet with no rail to open it from, so its
 * button starts the top-left tab bar.
 */
function DockviewGroupHeaderPrefix(props: IDockviewHeaderActionsProps) {
    const { isMobile } = useSidebar();
    const isTopLeft = useIsTopLeftGroup(props, isMobile);
    if (!isTopLeft) return null;
    return (
        <div className='flex h-full items-center border-r border-border px-1'>
            <SidebarTrigger />
        </div>
    );
}

export function AppDockviewShell(): React.JSX.Element {
    const router = useRouter();
    const location = useLocation();
    const isDarkMode = useTheme().resolvedTheme === 'dark';
    const [dockApi, setDockApi] = useState<DockviewApi | null>(null);
    const dockApiRef = useRef<DockviewApi | null>(null);
    const pendingOuterHrefRef = useRef<string | null>(null);

    useEffect(() => {
        dockApiRef.current = dockApi;
    }, [dockApi]);

    const theme: DockviewTheme = isDarkMode ? themeDark : themeLight;

    const navigateOuterToPanelHref = useCallback(
        (href: string) => {
            if (locationHref(router.state.location) === href) {
                pendingOuterHrefRef.current = null;
                return;
            }
            pendingOuterHrefRef.current = href;
            navigateToHref(router, href);
        },
        [router],
    );

    const onReady = useCallback(
        (event: DockviewReadyEvent) => {
            const { api } = event;
            if (api.panels.length > 0) {
                reconcileDockviewWithOuterLocation(
                    api,
                    router,
                    navigateOuterToPanelHref,
                );
                setDockApi(api);
                return;
            }

            if (restoreDockviewLayout(api, router)) {
                reconcileDockviewWithOuterLocation(
                    api,
                    router,
                    navigateOuterToPanelHref,
                );
                setDockApi(api);
                return;
            }

            const loc = router.state.location;
            const href = locationHref(loc);
            api.addPanel({
                id: newTabId(),
                component: 'default',
                title: '',
                params: tabParamsForHref(href),
                renderer: 'always',
            });
            setDockApi(api);
        },
        [navigateOuterToPanelHref, router],
    );

    useEffect(() => {
        const api = dockApi;
        if (!api) {
            return;
        }

        const sub = api.onDidLayoutChange(() => {
            schedulePersistDockviewLayout(api);
        });
        writeDockviewLayout(api);

        return () => {
            sub.dispose();
            schedulePersistDockviewLayout.flush();
        };
    }, [dockApi]);

    useEffect(() => {
        const api = dockApi;
        if (!api) {
            return;
        }
        const sub = api.onDidActivePanelChange(({ panel }) => {
            if (!panel) {
                return;
            }
            const href = (panel.params as AppRouteTabParams | undefined)?.href;
            if (!href) {
                return;
            }
            const cur = locationHref(router.state.location);
            if (cur === href) {
                return;
            }
            navigateOuterToPanelHref(href);
        });
        return () => sub.dispose();
    }, [dockApi, navigateOuterToPanelHref, router]);

    useEffect(() => {
        const api = dockApi;
        if (!api) {
            return;
        }
        const appTitle = document.title;
        let panelSub: DockviewIDisposable | undefined;
        const followPanel = (panel: IDockviewPanel | undefined) => {
            panelSub?.dispose();
            const show = () => {
                const tabTitle = (panel?.params as AppRouteTabParams | undefined)
                    ?.tabTitle;
                document.title = tabTitle ? `${tabTitle} · ${appTitle}` : appTitle;
            };
            show();
            panelSub = panel?.api.onDidParametersChange(show);
        };
        followPanel(api.activePanel);
        const sub = api.onDidActivePanelChange(({ panel }) => followPanel(panel));
        return () => {
            sub.dispose();
            panelSub?.dispose();
            document.title = appTitle;
        };
    }, [dockApi]);

    useEffect(() => {
        const api = dockApi;
        const panel = api?.activePanel;
        if (!api || !panel) {
            return;
        }

        const href = locationHref(location);
        const pendingHref = pendingOuterHrefRef.current;
        if (pendingHref !== null) {
            pendingOuterHrefRef.current = null;
            if (pendingHref === href) {
                return;
            }
        }

        if (panelHref(panel) === href || !isPanelHref(router, href)) {
            return;
        }

        updatePanelParams(panel.api, hrefOnlyTabParams(href));
        schedulePersistDockviewLayout(api);
    }, [dockApi, location, router]);

    useEffect(() => {
        const api = dockApi;
        if (!api) {
            return;
        }
        const sub = api.onDidRemovePanel(() => {
            queueMicrotask(() => {
                const a = dockApiRef.current;
                if (!a || a.panels.length > 0) {
                    return;
                }
                const loc = router.state.location;
                const href = locationHref(loc);
                a.addPanel({
                    id: newTabId(),
                    component: 'default',
                    title: '',
                    params: tabParamsForHref(href),
                    renderer: 'always',
                });
            });
        });
        return () => sub.dispose();
    }, [dockApi, router]);

    return (
        <DockviewReact
            className='cradle-dockview absolute inset-0 h-full w-full min-h-0'
            theme={theme}
            defaultRenderer='always'
            components={components}
            defaultTabComponent={AppDockviewTab}
            onReady={onReady}
            prefixHeaderActionsComponent={DockviewGroupHeaderPrefix}
            rightHeaderActionsComponent={DockviewGroupHeaderActions}
        />
    );
}
