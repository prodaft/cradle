import { SearchInput } from '@/components/base/search-input/search-input';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import {
    Sidebar,
    SidebarContent,
    SidebarGroup,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
} from '@/components/ui/sidebar';
import { Spinner } from '@/components/ui/spinner';
import { apiKey } from '@/hooks/query';
import {
    EMPTY_SEARCH_STATE,
    FREE_TEXT_SCHEMA,
    type SearchState,
} from '@/lib/search-query/search-schema';
import { $api } from '@services/openapi/client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useRouterState, useSearch } from '@tanstack/react-router';
import startCase from 'lodash/startCase';
import { useState } from 'react';
import TypeMappingsEditor from './type-mappings-editor';

type Item = { class_name: string; name: string };

export default function TypeMappingsList() {
    useDockPanelTab({
        title: 'Manage: Type mappings',
        icon: 'manage-type-mappings',
    });
    const router = useRouter();
    const location = useRouterState({
        select: (state) => state.location,
    });
    const search = useSearch({
        from: '/_authenticated/manage/_manage-auth/type-mappings',
    }) as Record<string, unknown>;

    const [searchState, setSearchState] = useState<SearchState>(EMPTY_SEARCH_STATE);
    const applied = searchState.q ?? '';
    const queryClient = useQueryClient();

    const { data: mappings = [], isPending } = $api.useQuery(
        'get',
        '/mappings/',
        { params: { query: applied ? { search: applied } : {} } },
        {
            meta: {
                showErrorToast: false,
                suppressNotification: true,
            },
        },
    );

    const [lastActive, setLastActive] = useState<Item | null>(null);
    const tab: string | undefined =
        (search.tab as string | undefined) ??
        lastActive?.class_name ??
        (mappings.length > 0 ? mappings[0]?.class_name : undefined);
    const listedActive = tab ? mappings.find((m) => m.class_name === tab) : undefined;
    if (listedActive && listedActive !== lastActive) setLastActive(listedActive);
    const activeMapping =
        listedActive ?? (lastActive?.class_name === tab ? lastActive : null);

    const selectItem = (item: Item) => {
        router.navigate({
            to: location.pathname as any,
            search: { ...search, tab: item.class_name } as any,
            replace: true,
        });
    };

    return (
        <div className='w-full h-full'>
            <div className='flex w-full h-full'>
                <Sidebar
                    collapsible='none'
                    className='border-r bg-background text-foreground [&_[data-slot=sidebar-inner]]:bg-background [&_[data-slot=sidebar-inner]]:text-foreground'
                >
                    <SidebarHeader className='p-4 border-b border-border'>
                        <SearchInput
                            schema={FREE_TEXT_SCHEMA}
                            value={searchState}
                            onApply={setSearchState}
                            placeholder='Search mappings...'
                            className='w-full min-w-0'
                        />
                    </SidebarHeader>
                    <SidebarContent>
                        <SidebarGroup>
                            <SidebarMenu>
                                {isPending ? (
                                    <div className='px-4 py-2 text-sm text-muted-foreground flex items-center gap-2'>
                                        <Spinner /> Loading...
                                    </div>
                                ) : mappings.length === 0 ? (
                                    <div className='p-2'>
                                        <Empty className='border-0 p-3'>
                                            <EmptyHeader className='max-w-none gap-0'>
                                                <EmptyDescription>
                                                    {applied
                                                        ? 'No mappings match your search'
                                                        : 'No type mappings found'}
                                                </EmptyDescription>
                                            </EmptyHeader>
                                        </Empty>
                                    </div>
                                ) : (
                                    mappings.map((item) => (
                                        <SidebarMenuItem key={item.class_name}>
                                            <SidebarMenuButton
                                                isActive={tab === item.class_name}
                                                onClick={() => selectItem(item)}
                                                tooltip={startCase(item.name)}
                                            >
                                                <span>{startCase(item.name)}</span>
                                            </SidebarMenuButton>
                                        </SidebarMenuItem>
                                    ))
                                )}
                            </SidebarMenu>
                        </SidebarGroup>
                    </SidebarContent>
                </Sidebar>

                <div className='flex-1 flex flex-col'>
                    {activeMapping ? (
                        <TypeMappingsEditor
                            id={tab!}
                            name={activeMapping.name || tab!}
                            onSave={() => {
                                queryClient.invalidateQueries({
                                    queryKey: apiKey('/mappings/'),
                                });
                            }}
                        />
                    ) : (
                        <div className='flex-1 flex items-center justify-center'>
                            <div className='text-center'>
                                <p className='text-muted-foreground'>
                                    Select a type mapping to edit
                                </p>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
