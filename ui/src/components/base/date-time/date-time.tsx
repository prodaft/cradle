import { useFormatDateTime } from '@/lib/date-format';

export function DateTime({
    value,
    fallback,
}: {
    value: string | Date | null | undefined;
    fallback?: string;
}) {
    const formatDateTime = useFormatDateTime();
    if (!value) return formatDateTime(value, fallback);
    return (
        <time dateTime={new Date(value).toISOString()}>{formatDateTime(value)}</time>
    );
}
