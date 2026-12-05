import type { ComboboxOption } from '@/components/custom/combobox';
import { $api } from '@services/openapi/client';

import { useMemo } from 'react';

/** Teams as combobox options, for reserving an entity type to them. */
export function useTeamOptions(): ComboboxOption[] {
    const { data: teamsPage } = $api.useQuery('get', '/teams/', {
        params: { query: { page: 1, page_size: 200 } },
    });

    return useMemo(
        () =>
            (teamsPage?.results ?? []).map((team) => ({
                value: team.id as string,
                label: team.name,
            })),
        [teamsPage],
    );
}
