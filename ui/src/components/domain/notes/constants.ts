export enum ViewMode {
    CONTENT = 'content',
    GRAPH = 'graph',
    HISTORY = 'history',
}

/** Sections the note sidebar can show. */
export const SIDEBAR_SECTIONS = ['outline', 'files', 'references'] as const;
export type SidebarSection = (typeof SIDEBAR_SECTIONS)[number];

export const SIDEBAR_SECTION_TITLES: Record<SidebarSection, string> = {
    outline: 'Outline',
    files: 'Files',
    references: 'References',
};
