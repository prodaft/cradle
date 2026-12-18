import { format } from 'date-fns';

/**
 * Merges Tailwind CSS classes: conditional joining (like clsx) plus conflict resolution
 * (like tailwind-merge). Provided by the `cn` package, which the shadcn components in
 * `components/ui` also import directly.
 */
export { cn } from 'cn';

/** Formats a timestamp as `dd/MM/yyyy, HH:mm`, or returns `fallback` when it is empty. */
export function formatDateTime(
    value: string | Date | null | undefined,
    fallback = 'N/A',
): string {
    return value ? format(new Date(value), 'dd/MM/yyyy, HH:mm') : fallback;
}

/**
 * A count with its noun, e.g. "1 file", "0 files", "3 files". Only exactly one is singular;
 * pass `plural` for irregular nouns ("entity" -> "entities").
 */
export function pluralize(
    count: number,
    singular: string,
    plural = `${singular}s`,
): string {
    return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Group items into a Map by key, keeping first-seen order of keys and items (like
 * `Map.groupBy`, which the browsers this app supports do not all have yet).
 */
export function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
    const groups = new Map<K, T[]>();
    for (const item of items) {
        const key = keyOf(item);
        const group = groups.get(key);
        if (group) group.push(item);
        else groups.set(key, [item]);
    }
    return groups;
}
