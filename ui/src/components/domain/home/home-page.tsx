import { GlobeHorizon } from '@/components/domain/home/globe-horizon';
import SearchDialog from '@/components/domain/search/search-command';
import { useDockPanelTab } from '@/components/layout/dock-panel-tab-context';
import { Kbd } from '@/components/ui/kbd';
import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { useTheme } from 'next-themes';
import { useEffect, useRef, useState } from 'react';

const CLOCK_MS = 60_000;

/** The current time, updated every minute: dock tabs stay mounted for hours. */
function useClock(): Date {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const timer = window.setInterval(() => setNow(new Date()), CLOCK_MS);
        return () => window.clearInterval(timer);
    }, []);
    return now;
}

function greetingFor(hour: number): string {
    if (hour < 5) return 'Good evening';
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
}

/** `/home` route: a minimal start page with a greeting, search and a globe. */
export default function HomePage() {
    useDockPanelTab({ title: 'Home', icon: 'home' });
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const now = useClock();
    const isDarkMode = useTheme().resolvedTheme === 'dark';
    const horizonRef = useRef<HTMLDivElement>(null);

    const { data: profile } = $api.useQuery('get', '/users/{user_id}/', {
        params: { path: { user_id: 'me' } },
    });
    const username = profile?.username;

    return (
        <div className='relative flex h-full min-h-0 flex-col overflow-hidden bg-background'>
            <GlobeHorizon
                horizonRef={horizonRef}
                showStars={isDarkMode}
                className='absolute inset-0'
            >
                <p className='absolute right-8 bottom-5 bg-black/60 px-2 py-1 font-mono text-xs text-neutral-200 backdrop-blur-sm'>
                    Imagery: NASA Earth Observatory
                    {isDarkMode && ' · Stars: ESA Hipparcos'}
                </p>
            </GlobeHorizon>
            <div className='relative z-10 flex flex-col items-center gap-4 px-6 pt-16 text-center sm:pt-20'>
                <h1 className='text-4xl font-light tracking-tight sm:text-5xl'>
                    {greetingFor(now.getHours())}
                    {username ? `, ${username}` : ''}.
                </h1>
                <button
                    type='button'
                    onClick={() => setIsSearchOpen(true)}
                    className='mt-3 flex h-13 w-full max-w-xl items-center gap-3 border border-border bg-card/70 px-4 text-left text-base text-muted-foreground backdrop-blur-sm transition-colors hover:border-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
                >
                    <MagnifyingGlassIcon weight='bold' className='size-4.5 shrink-0' />
                    <span className='flex-1 truncate'>
                        Search entries, notes, artifacts…
                    </span>
                    <Kbd>/</Kbd>
                </button>
            </div>

            {/* The globe rises from here; its stars fill the whole page behind the text. */}
            <div ref={horizonRef} className='-mt-10 min-h-64 flex-1' />

            <SearchDialog
                isOpen={isSearchOpen}
                onClose={() => setIsSearchOpen(false)}
            />
        </div>
    );
}
