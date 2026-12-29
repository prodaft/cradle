import type { DockviewPanelApi } from 'dockview-react';
import {
    createContext,
    type ReactNode,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useSyncExternalStore,
} from 'react';

export type DockPanelTabIcon =
    | 'account-settings'
    | 'dashboard'
    | 'digest-data'
    | 'enrichment'
    | 'error'
    | 'fleeting-note'
    | 'files'
    | 'home'
    | 'manage'
    | 'manage-enrichment'
    | 'manage-entities'
    | 'manage-entry-classes'
    | 'manage-report-templates'
    | 'manage-settings'
    | 'manage-teams'
    | 'manage-type-mappings'
    | 'manage-users'
    | 'knowledge-graph'
    | 'notes'
    | 'not-found'
    | 'reports';

export interface DockPanelTabMetadata {
    title: string;
    icon: DockPanelTabIcon;
}

/** Other people working in a panel's page, shown as a dot on its tab. */
export interface DockPanelTabPresence {
    names: string[];
    color: string;
}

/** Tooltip for the people shown working in a page, on its tab and in the page itself. */
export function alsoEditingLabel(names: readonly string[]): string {
    return `Also editing: ${names.join(', ')}`;
}

type DockPanelTabParams = {
    tabTitle?: string;
    tabIcon?: DockPanelTabIcon | null;
};

interface DockPanelTabContextValue {
    panelId: string;
    title: string;
    setMetadata: (metadata: DockPanelTabMetadata) => void;
}

const DockPanelTabContext = createContext<DockPanelTabContextValue | null>(null);

/** Provides a route-scoped way for pages to update their Dockview tab metadata. */
export function DockPanelTabProvider({
    panelApi,
    title,
    children,
}: {
    panelApi: DockviewPanelApi;
    title: string;
    children: ReactNode;
}) {
    const setMetadata = useCallback(
        ({ title, icon }: DockPanelTabMetadata) => {
            panelApi.updateParameters({
                ...panelApi.getParameters<DockPanelTabParams>(),
                tabTitle: title,
                tabIcon: icon,
            });
            panelApi.setTitle(title);
        },
        [panelApi],
    );

    const value = useMemo(
        () => ({ panelId: panelApi.id, title, setMetadata }),
        [panelApi.id, title, setMetadata],
    );

    return (
        <DockPanelTabContext.Provider value={value}>
            {children}
        </DockPanelTabContext.Provider>
    );
}

/** Sets the dock panel tab metadata while this route is mounted (in-app dock tabs). */
export function useDockPanelTab(
    metadata: DockPanelTabMetadata,
    enabled: boolean = true,
): void {
    const setMetadata = useContext(DockPanelTabContext)?.setMetadata;
    const { icon, title } = metadata;
    useEffect(() => {
        if (!setMetadata || !enabled) {
            return;
        }
        setMetadata({ icon, title });
    }, [enabled, icon, setMetadata, title]);
}

/** The current dock panel's tab title; empty outside a dock panel. */
export function useDockPanelTabTitle(): string {
    return useContext(DockPanelTabContext)?.title ?? '';
}

// Presence lives in memory, not in the panel parameters: those are saved with the
// layout, so a reload would bring back a dot for a session that is gone.
const presenceByPanel = new Map<string, DockPanelTabPresence>();
const presenceListeners = new Set<() => void>();

function subscribePresence(listener: () => void): () => void {
    presenceListeners.add(listener);
    return () => presenceListeners.delete(listener);
}

function setPresence(panelId: string, presence: DockPanelTabPresence | null): void {
    if (presence) presenceByPanel.set(panelId, presence);
    else presenceByPanel.delete(panelId);
    presenceListeners.forEach((listener) => listener());
}

/** Shows who else is in this route's page on its dock tab, while mounted. */
export function useDockPanelTabPresence(presence: DockPanelTabPresence | null): void {
    const panelId = useContext(DockPanelTabContext)?.panelId;
    useEffect(() => {
        if (!panelId) return;
        setPresence(panelId, presence);
        return () => setPresence(panelId, null);
    }, [panelId, presence]);
}

/** Who else is in the page of the dock panel with this id. */
export function useDockPanelPresence(panelId: string): DockPanelTabPresence | null {
    return useSyncExternalStore(
        subscribePresence,
        () => presenceByPanel.get(panelId) ?? null,
    );
}
