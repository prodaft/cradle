import { $api } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { format } from 'date-fns';
import { useEffect, useSyncExternalStore } from 'react';

export type DateFormat = NonNullable<
    components['schemas']['UserRetrieve']['date_format']
>;

export const DATE_FORMATS: Record<DateFormat, { label: string; pattern: string }> = {
    day_first: { label: 'Day first', pattern: 'dd/MM/yyyy, HH:mm' },
    month_first: { label: 'Month first', pattern: 'MM/dd/yyyy, h:mm a' },
    month_name: { label: 'Month name', pattern: 'd MMM yyyy, HH:mm' },
    iso: { label: 'ISO 8601', pattern: 'yyyy-MM-dd HH:mm' },
};

const CACHE_KEY = 'dateFormat';
const DEFAULT_DATE_FORMAT: DateFormat = 'day_first';

const isDateFormat = (value: unknown): value is DateFormat =>
    typeof value === 'string' && Object.hasOwn(DATE_FORMATS, value);

function readCachedDateFormat(): DateFormat {
    const stored = localStorage.getItem(CACHE_KEY);
    return isDateFormat(stored) ? stored : DEFAULT_DATE_FORMAT;
}

let current = readCachedDateFormat();
const listeners = new Set<() => void>();

function update(value: DateFormat) {
    if (value === current) return;
    current = value;
    listeners.forEach((listener) => listener());
}

const onStorage = (event: StorageEvent) => {
    if (event.key === CACHE_KEY) update(readCachedDateFormat());
};

function subscribe(listener: () => void) {
    if (listeners.size === 0) window.addEventListener('storage', onStorage);
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener('storage', onStorage);
    };
}

export function useDateFormatSync(enabled: boolean) {
    const { data: saved } = $api.useQuery(
        'get',
        '/users/{user_id}/',
        { params: { path: { user_id: 'me' } } },
        { enabled, select: (user) => user.date_format },
    );
    useEffect(() => {
        if (!saved) return;
        localStorage.setItem(CACHE_KEY, saved);
        update(saved);
    }, [saved]);
}

export function useDateFormat(): DateFormat {
    return useSyncExternalStore(subscribe, () => current);
}

export function useFormatDateTime() {
    const { pattern } = DATE_FORMATS[useDateFormat()];
    return (value: string | Date | null | undefined, fallback = 'N/A') =>
        value ? format(new Date(value), pattern) : fallback;
}
