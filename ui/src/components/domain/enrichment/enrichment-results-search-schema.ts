import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import type { components } from '@services/openapi/schema';
import * as z from 'zod';

type EnrichmentRequestEnricher = components['schemas']['EnrichmentRequestEnricher'];

export const enricherSlug = (enricher: EnrichmentRequestEnricher) =>
    (enricher.display_name || enricher.enricher_type || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

export function enrichmentResultsSearchSchema(
    enrichers: readonly EnrichmentRequestEnricher[],
): SearchSchema {
    return {
        qualifiers: [
            {
                key: 'enricher',
                description: 'enricher',
                kind: 'enum',
                multiple: true,
                values: enrichers.map((e) => ({
                    value: enricherSlug(e),
                    label: e.display_name,
                })),
            },
            { key: 'created', kind: 'date', description: 'created' },
        ],
    };
}

export const validateSearchSchema = z.object(
    pagedSearchParamsShape(enrichmentResultsSearchSchema([])),
);
