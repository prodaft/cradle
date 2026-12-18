import { useRouter, useRouterState } from '@tanstack/react-router';
import { useCallback } from 'react';

/**
 * Page navigation for a list whose page lives in `<prefix>_page` / `<prefix>_pagesize`
 * URL search params. Both replace the current history entry; changing the page size
 * returns to page 1.
 */
export function useSearchParamPaging(prefix: string) {
    const router = useRouter();
    const pathname = useRouterState({ select: (state) => state.location.pathname });

    const goToPage = useCallback(
        (page: number) => {
            router.navigate({
                to: pathname as any,
                search: ((prev: any) => ({ ...prev, [`${prefix}_page`]: page })) as any,
                replace: true,
            });
        },
        [router, pathname, prefix],
    );

    const changePageSize = useCallback(
        (size: number) => {
            router.navigate({
                to: pathname as any,
                search: ((prev: any) => ({
                    ...prev,
                    [`${prefix}_page`]: 1,
                    [`${prefix}_pagesize`]: size,
                })) as any,
                replace: true,
            });
        },
        [router, pathname, prefix],
    );

    return { goToPage, changePageSize };
}
