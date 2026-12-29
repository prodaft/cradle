import { useDockPanelTabTitle } from '@/components/layout/dock-panel-tab-context';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthState } from '@/hooks/auth/use-auth';
import { canOpenManagePath } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { Link, useRouterState } from '@tanstack/react-router';
import { Fragment, useMemo, type ReactNode } from 'react';

/** Pages with pages beneath them, which a breadcrumb links back to, keyed by path. */
const PAGE_LABELS: Record<string, string> = {
    '/notes': 'Notes',
    '/digest-data': 'Digest data',
    '/enrichment': 'Enrichment',
    '/manage/users': 'Users',
    '/manage/entities': 'Entities',
    '/manage/teams': 'Teams',
    '/manage/entry-classes': 'Entry classes',
    '/manage/type-mappings': 'Type mappings',
    '/manage/report-templates': 'Report templates',
    '/manage/enrichment': 'Enrichment',
};

interface Breadcrumb {
    /** The pages above the current one that can be opened, top first. */
    parents: { label: string; to: string }[];
    /** Null while the page name is still loading (the dock tab title is empty). */
    current: string | null;
}

/**
 * Path segments that are not pages of their own, like `/manage` (a redirect) or a
 * dashboard's entry class, are left out, and so are pages the user may not open.
 */
function buildBreadcrumb(pathname: string, title: string, role: string): Breadcrumb {
    const segments = pathname.split('/').filter(Boolean);
    const parents = segments.slice(0, -1).flatMap((_, index) => {
        const path = `/${segments.slice(0, index + 1).join('/')}`;
        const label = PAGE_LABELS[path];
        // Team leads may open an entity's settings but not the entities list.
        const canOpen = !path.startsWith('/manage/') || canOpenManagePath(path, role);
        return label && canOpen ? [{ label, to: path }] : [];
    });
    return { parents, current: title || null };
}

interface PageBarProps {
    /** Keep the bar in view on a page that scrolls as a whole. */
    sticky?: boolean;
    /** The page's actions, at the right end. */
    children?: ReactNode;
}

/**
 * The bar at the top of a dock panel's page: the page's path, with links to the pages
 * above it, then the page's actions. Takes the page name from the dock tab title, so
 * it must be rendered inside a dock panel's router.
 */
export default function PageBar({ sticky = false, children }: PageBarProps) {
    const title = useDockPanelTabTitle();
    const { role } = useAuthState();
    const pathname = useRouterState({ select: (state) => state.location.pathname });
    const { parents, current } = useMemo(
        () => buildBreadcrumb(pathname, title, role),
        [pathname, title, role],
    );

    const showPath = parents.length > 0 || title !== '';
    if (!showPath && !children) return null;

    return (
        <div
            data-sticky-page-bar={sticky || undefined}
            className={cn(
                'flex h-10 shrink-0 items-center gap-1 border-b border-border pr-2 pl-4',
                sticky && 'sticky top-0 z-20 bg-background',
            )}
        >
            {showPath && (
                <nav
                    aria-label='Breadcrumb'
                    className='-ml-1 flex min-w-0 items-center gap-1.5 overflow-x-clip pl-1 text-sm text-muted-foreground'
                >
                    {parents.map((parent) => (
                        <Fragment key={parent.to}>
                            {/* Exact, so the link is not marked as the current page
                                too, as an ancestor of it. */}
                            <Link
                                to={parent.to as any}
                                activeOptions={{ exact: true }}
                                className='shrink-0 hover:text-foreground'
                            >
                                {parent.label}
                            </Link>
                            <span aria-hidden='true'>/</span>
                        </Fragment>
                    ))}
                    {current === null ? (
                        <Skeleton className='h-4 w-24' aria-label='Loading' />
                    ) : (
                        <span aria-current='page' className='truncate text-foreground'>
                            {current}
                        </span>
                    )}
                </nav>
            )}
            {children && (
                <div className='ml-auto flex shrink-0 items-center gap-1'>
                    {children}
                </div>
            )}
        </div>
    );
}
