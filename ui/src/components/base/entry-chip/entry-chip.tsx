import { Badge } from '@/components/custom/badge';
import type { components } from '@services/openapi/schema';

type EntrySerializerMinimal = components['schemas']['EntrySerializerMinimal'];

/**
 * Compact entry display: subtype badge (in the entry's color) followed by its name.
 */
export function EntryChip({ entry }: { entry?: EntrySerializerMinimal | null }) {
    if (!entry) return <span className='text-muted-foreground'>—</span>;
    return (
        <div className='flex min-w-0 items-center gap-2'>
            <Badge
                className={`rounded-full flex-shrink-0 ${entry.color ? '' : 'bg-muted'}`}
                style={entry.color ? { backgroundColor: entry.color } : undefined}
            >
                {entry.subtype}
            </Badge>
            <span className='truncate text-foreground' title={entry.name}>
                {entry.name}
            </span>
        </div>
    );
}
