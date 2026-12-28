import type { QualifierSpec, SearchSchema } from '@/lib/search-query/search-schema';
import { pluralize } from '@/lib/utils';

const DEPTH_OPTIONS = [1, 2, 3, 4, 5] as const;
export const DEFAULT_DEPTH = 2;

const DEPTH_QUALIFIER: QualifierSpec = {
    key: 'depth',
    aliases: ['steps'],
    description: 'max. steps',
    kind: 'enum',
    values: DEPTH_OPTIONS.map((d) => ({
        value: String(d),
        label: pluralize(d, 'step'),
    })),
};

export function relationsSearchSchema(classes: string[]): SearchSchema {
    return {
        qualifiers: [
            {
                key: 'class',
                aliases: ['type', 'subtype'],
                description: 'entry class',
                kind: 'enum',
                multiple: true,
                values: [...classes]
                    .sort((a, b) => a.localeCompare(b))
                    .map((value) => ({ value })),
            },
            DEPTH_QUALIFIER,
        ],
    };
}
