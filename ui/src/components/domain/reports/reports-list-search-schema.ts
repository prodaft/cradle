import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import {
    downloadStrategyEnumValues,
    reportStatusEnumValues,
} from '@services/openapi/schema';
import startCase from 'lodash/startCase';
import * as z from 'zod';

const STRATEGY_LABELS: Record<(typeof downloadStrategyEnumValues)[number], string> = {
    html: 'HTML',
    plain: 'Plain Text',
    json: 'JSON',
    pdf: 'PDF',
};

export const SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        {
            key: 'status',
            kind: 'enum',
            description: 'status',
            values: reportStatusEnumValues.map((value) => ({
                value,
                label: startCase(value),
            })),
        },
        {
            key: 'strategy',
            aliases: ['format'],
            kind: 'enum',
            description: 'export format',
            values: downloadStrategyEnumValues.map((value) => ({
                value,
                label: STRATEGY_LABELS[value],
            })),
        },
        {
            key: 'anonymized',
            kind: 'enum',
            description: 'whether the report was anonymized',
            values: [
                { value: 'yes', label: 'Yes' },
                { value: 'no', label: 'No' },
            ],
        },
        { key: 'created', kind: 'date', description: 'created' },
    ],
    sortFields: [
        { value: 'title', label: 'Title' },
        { value: 'strategy', label: 'Strategy' },
        { value: 'anonymized', label: 'Anonymized' },
        { value: 'status', label: 'Status' },
        { value: 'created', label: 'Created At', api: 'created_at' },
    ],
};

export const validateSearchSchema = z.object(pagedSearchParamsShape(SEARCH_SCHEMA));
