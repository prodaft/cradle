import type { SearchSchema } from '@/lib/search-query/search-schema';

export const SESSIONS_PARAM_PREFIX = 'sessions';

export const SESSIONS_SEARCH_SCHEMA: SearchSchema = {
    sortFields: [
        { value: 'device_info', label: 'Device' },
        { value: 'ip_address', label: 'IP address' },
        { value: 'created', label: 'Created', api: 'created_at' },
        { value: 'last_activity', label: 'Last activity', api: 'last_activity_at' },
        { value: 'expires_at', label: 'Expires' },
    ],
};
