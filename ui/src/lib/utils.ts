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
