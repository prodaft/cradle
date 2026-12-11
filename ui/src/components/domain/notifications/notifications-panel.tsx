import PageLoader from '@/components/base/page-loader/page-loader';
import { Badge } from '@/components/custom/badge';
import { TooltipHint } from '@/components/custom/tooltip';
import InlineLoadError from '@/components/feedback/inline-load-error';
import SectionLoadError from '@/components/feedback/section-load-error';
import { Button } from '@/components/ui/button';
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { queryKeys } from '@/hooks/query';
import { isLoadFailure, isRetryableError } from '@/lib/api';
import { BellRingingIcon, XIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import { useQueryClient } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import NotificationCard from './notification-card';

type FilterMode = 'all' | 'unread';

interface NotificationsPanelProps {
    unreadCount: number;
    onClose?: () => void;
}

const PAGE_SIZE = 20;
const ESTIMATED_NOTIFICATION_HEIGHT = 140;
const OVERSCAN = 5;

/**
 * NotificationsPanel - Displays a virtualized scrollable list of user notifications.
 *
 * Rendered as a resizable side panel in MainLayout. Fetches notifications on mount
 * with infinite scroll pagination. Uses virtual scrolling for performance.
 */
export default function NotificationsPanel({
    unreadCount,
    onClose,
}: NotificationsPanelProps) {
    const queryClient = useQueryClient();
    const [filter, setFilter] = useState<FilterMode>('all');
    const scrollAreaContainerRef = useRef<HTMLDivElement>(null);

    const getScrollElement = useCallback((): HTMLDivElement | null => {
        return (
            scrollAreaContainerRef.current?.querySelector<HTMLDivElement>(
                '[data-slot="scroll-area-viewport"]',
            ) ?? null
        );
    }, []);

    const {
        data: notificationPages,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage,
        isFetchNextPageError,
        isLoading,
        dataUpdatedAt,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useInfiniteQuery(
        'get',
        '/notifications/',
        {
            params: {
                query: {
                    page_size: PAGE_SIZE,
                    ...(filter === 'unread' ? { unread_only: true } : {}),
                },
            },
        },
        {
            pageParamName: 'page',
            getNextPageParam: (lastPage) => {
                if (lastPage.page < lastPage.total_pages) {
                    return lastPage.page + 1;
                }
                return undefined;
            },
            initialPageParam: 1,
        },
    );

    useEffect(() => {
        if (filter !== 'all' || !dataUpdatedAt || unreadCount === 0) return;
        void fetchClient.POST('/notifications/mark-read/').then(({ error }) => {
            if (error) return;
            void queryClient.invalidateQueries({
                queryKey: queryKeys.notifications.unreadCount(),
            });
        });
    }, [filter, dataUpdatedAt, unreadCount, queryClient]);

    const notifications = useMemo(() => {
        return notificationPages?.pages.flatMap((page) => page.results) ?? [];
    }, [notificationPages]);

    const virtualizer = useVirtualizer({
        count: hasNextPage ? notifications.length + 1 : notifications.length,
        getScrollElement,
        estimateSize: () => ESTIMATED_NOTIFICATION_HEIGHT,
        overscan: OVERSCAN,
    });

    const virtualItems = virtualizer.getVirtualItems();

    const loadMore = useCallback(() => {
        if (hasNextPage && !isFetchingNextPage) {
            fetchNextPage();
        }
    }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

    // A 4xx (e.g. a page gone since the list shrank) needs the pages reloaded.
    const retryNextPage = () =>
        void (isRetryableError(error) ? fetchNextPage() : refetch());

    useEffect(() => {
        const lastItem = virtualItems[virtualItems.length - 1];
        if (!lastItem) return;

        if (
            lastItem.index >= notifications.length - 1 &&
            hasNextPage &&
            !isFetching &&
            !isFetchNextPageError
        ) {
            loadMore();
        }
    }, [
        virtualItems,
        notifications.length,
        hasNextPage,
        isFetching,
        isFetchNextPageError,
        loadMore,
    ]);

    useEffect(() => {
        getScrollElement()?.scrollTo({ top: 0 });
    }, [filter, getScrollElement]);

    const loadError = error ?? failureReason;
    const failed = isLoadFailure(loadError, notificationPages);
    const isInitialLoad = isLoading && notifications.length === 0;
    const isEmpty = !isInitialLoad && notifications.length === 0;

    return (
        <div
            className='w-full h-full flex flex-col overflow-hidden bg-card'
            data-testid='notifications-panel'
        >
            {/* Header */}
            <div className='flex items-center justify-between gap-2 px-4 h-14 border-b border-border shrink-0'>
                <div className='flex items-center gap-2 min-w-0'>
                    <h2 className='text-base font-semibold text-foreground truncate'>
                        Notifications
                    </h2>
                    {unreadCount > 0 && (
                        <Badge variant='default' className='tabular-nums'>
                            {unreadCount > 99 ? '99+' : unreadCount}
                        </Badge>
                    )}
                </div>
                {onClose && (
                    <TooltipHint label='Close'>
                        <Button
                            variant='ghost'
                            size='icon-sm'
                            onClick={onClose}
                            aria-label='Close notifications'
                        >
                            <XIcon weight='bold' />
                        </Button>
                    </TooltipHint>
                )}
            </div>

            {/* Filter tabs */}
            <div className='px-3 pt-3 pb-2 shrink-0'>
                <Tabs value={filter} onValueChange={(v) => setFilter(v as FilterMode)}>
                    <TabsList className='w-full'>
                        <TabsTrigger value='all'>All</TabsTrigger>
                        <TabsTrigger value='unread'>
                            Unread
                            {unreadCount > 0 && (
                                <Badge
                                    variant='secondary'
                                    size='sm'
                                    className='tabular-nums'
                                >
                                    {unreadCount > 99 ? '99+' : unreadCount}
                                </Badge>
                            )}
                        </TabsTrigger>
                    </TabsList>
                </Tabs>
            </div>

            {/* Body */}
            {failed ? (
                <div className='flex-1 min-h-0 flex items-center justify-center p-4'>
                    <SectionLoadError
                        title="Couldn't load notifications"
                        error={loadError}
                        onRetry={() => void refetch()}
                        retrying={isFetching}
                    />
                </div>
            ) : isInitialLoad ? (
                <div className='flex-1 min-h-0 flex items-center justify-center p-3'>
                    <PageLoader fill='container' />
                </div>
            ) : isEmpty ? (
                <div className='flex-1 min-h-0 flex items-center justify-center p-4'>
                    <Empty className='border-0'>
                        <EmptyHeader>
                            <EmptyMedia variant='icon'>
                                <BellRingingIcon weight='duotone' />
                            </EmptyMedia>
                            <EmptyTitle>
                                {filter === 'unread'
                                    ? "You're all caught up"
                                    : 'No notifications yet'}
                            </EmptyTitle>
                            <EmptyDescription>
                                {filter === 'unread'
                                    ? 'New unread notifications will appear here.'
                                    : "We'll let you know when something needs your attention."}
                            </EmptyDescription>
                        </EmptyHeader>
                    </Empty>
                </div>
            ) : (
                <div
                    ref={scrollAreaContainerRef}
                    className='flex min-h-0 flex-1 flex-col min-w-0'
                >
                    <ScrollArea className='min-h-0 flex-1'>
                        <div
                            style={{
                                height: `${virtualizer.getTotalSize()}px`,
                                width: '100%',
                                position: 'relative',
                            }}
                        >
                            {virtualItems.map((virtualItem) => {
                                const isLoaderRow =
                                    virtualItem.index >= notifications.length;
                                const notification = notifications[virtualItem.index];

                                return (
                                    <div
                                        key={virtualItem.key}
                                        data-index={virtualItem.index}
                                        ref={virtualizer.measureElement}
                                        style={{
                                            position: 'absolute',
                                            top: 0,
                                            left: 0,
                                            width: '100%',
                                            transform: `translateY(${virtualItem.start}px)`,
                                        }}
                                    >
                                        <div className='px-3 py-1.5'>
                                            {isLoaderRow ? (
                                                <div className='flex justify-center p-4'>
                                                    {isFetchingNextPage ? (
                                                        <Spinner className='size-6' />
                                                    ) : isFetchNextPageError ? (
                                                        <InlineLoadError
                                                            what='more notifications'
                                                            error={error}
                                                            onRetry={retryNextPage}
                                                        />
                                                    ) : (
                                                        <span className='text-xs text-muted-foreground'>
                                                            Load more...
                                                        </span>
                                                    )}
                                                </div>
                                            ) : notification ? (
                                                <NotificationCard
                                                    notification={notification}
                                                />
                                            ) : null}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </ScrollArea>
                </div>
            )}
        </div>
    );
}
