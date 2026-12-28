import {
    HISTORY_PARAM_PREFIX,
    HISTORY_SEARCH_SCHEMA,
} from '@/components/domain/history/history-search-schema';
import { ACCESS_QUALIFIER } from '@/components/domain/manage/access-options';
import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape, tabParam } from '@/lib/search-query/url-state';
import { type components, teamRoleEnumValues } from '@services/openapi/schema';
import * as z from 'zod';

type TeamRole = components['schemas']['TeamRoleEnum'];

export const TEAM_MEMBERS_PARAM_PREFIX = 'members';
export const TEAM_ACCESS_PARAM_PREFIX = 'access';

export const ROLE_LABELS = {
    lead: 'Lead',
    member: 'Member',
} satisfies Record<TeamRole, string>;

export const ROLE_OPTIONS = teamRoleEnumValues.map((value) => ({
    value,
    label: ROLE_LABELS[value],
}));

export const TEAM_MEMBERS_SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        {
            key: 'role',
            kind: 'enum',
            description: 'role in the team',
            values: ROLE_OPTIONS,
        },
    ],
};

export function teamAccessSearchSchema(classes: string[]): SearchSchema {
    return {
        qualifiers: [
            {
                ...ACCESS_QUALIFIER,
                values: ACCESS_QUALIFIER.values.filter((v) => v.value !== 'none'),
            },
            {
                key: 'class',
                aliases: ['type', 'subtype'],
                kind: 'enum',
                description: 'entity class',
                multiple: true,
                values: [...classes]
                    .sort((a, b) => a.localeCompare(b))
                    .map((value) => ({ value })),
            },
        ],
    };
}

export const validateSearchSchema = z.object({
    tab: tabParam,
    ...pagedSearchParamsShape(TEAM_MEMBERS_SEARCH_SCHEMA, TEAM_MEMBERS_PARAM_PREFIX),
    ...pagedSearchParamsShape(teamAccessSearchSchema([]), TEAM_ACCESS_PARAM_PREFIX),
    ...pagedSearchParamsShape(HISTORY_SEARCH_SCHEMA, HISTORY_PARAM_PREFIX),
});
