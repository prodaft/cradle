import type { SearchSchema } from '@/lib/search-query/search-schema';
import { pagedSearchParamsShape } from '@/lib/search-query/url-state';
import {
    pathsFilesGetParametersQueryStatusValues as FILE_STATUSES,
    type operations,
} from '@services/openapi/schema';
import * as z from 'zod';

type FileStatus = NonNullable<
    NonNullable<operations['files_list']['parameters']['query']>['status']
>;

const FILE_STATUS_LABELS = {
    healthy: 'Healthy (hashed)',
    warning: 'Warning (missing hash)',
} satisfies Record<FileStatus, string>;

export const DEFAULT_ORDER_BY = '-created_at';

export const FILES_SEARCH_SCHEMA: SearchSchema = {
    qualifiers: [
        {
            key: 'status',
            kind: 'enum',
            description: 'status',
            values: FILE_STATUSES.map((value) => ({
                value,
                label: FILE_STATUS_LABELS[value],
            })),
        },
        {
            key: 'mimetype',
            kind: 'text',
            aliases: ['type'],
            description: 'mimetype, * wildcard',
            example: 'image/*',
            values: [
                { value: 'application/pdf' },
                { value: 'image/*' },
                { value: 'text/*' },
            ],
        },
        {
            key: 'uploaded',
            aliases: ['created'],
            kind: 'date',
            description: 'uploaded',
        },
    ],
    sortFields: [
        { value: 'file_name', api: 'name' },
        { value: 'created', api: 'created_at' },
        { value: 'mimetype', api: 'mime_type' },
        { value: 'file_size', api: 'size' },
    ],
};

export const validateSearchSchema = z.object(
    pagedSearchParamsShape(FILES_SEARCH_SCHEMA),
);
