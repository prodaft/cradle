/**
 * API Error Handler and Response Utilities
 *
 * Utilities for parsing and handling RFC 9457 compliant API errors.
 * All functions are explicit and require manual invocation.
 */

import { SessionExpiredException } from '@services/openapi/auth-exceptions';
import type { components } from '@services/openapi/schema';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

/** RFC 9457 error body, as documented for every API error response. */
type ApiErrorBody = components['schemas']['ErrorResponse'];

/** Every machine-readable `code` the backend can return. */
type ApiErrorCode = components['schemas']['ErrorCodeEnum'];

/** Codes produced on the client when there is no backend error body. */
type ClientErrorCode = 'NETWORK_ERROR' | 'SESSION_EXPIRED';

/**
 * Parsed API error structure
 */
interface ParsedAPIError {
    code: ApiErrorCode | ClientErrorCode;
    detail: string;
    status: number;
    title: string;
    type?: string;
    instance: string;
    timestamp: string;
    isValidationError: boolean;
    fieldErrors: Record<string, string[]>;
    raw: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object';
}

function isErrorBody(value: unknown): value is Partial<ApiErrorBody> {
    if (!isRecord(value) || 'response' in value) return false;
    return typeof value.detail === 'string' || typeof value.code === 'string';
}

function isThrownApiError(
    value: unknown,
): value is { response: Response; error?: unknown } {
    return isRecord(value) && value.response instanceof Response;
}

const isServiceNotAvailable = (status: number) =>
    status === 502 || status === 503 || status === 504;

/** For an answer without an error body, such as a proxy's HTML page. */
function detailForStatus(status: number): string {
    if (isServiceNotAvailable(status)) {
        return 'The server is not responding. Try again in a moment.';
    }
    if (status >= 500) {
        return 'Something went wrong on the server. Try again, and contact an administrator if it keeps happening.';
    }
    return 'An error occurred';
}

/** The API's error format for an answer that has none, such as a proxy's HTML error page. */
export function errorBodyForStatus(status: number): Partial<ApiErrorBody> {
    const title = isServiceNotAvailable(status) ? 'Service Not Available' : undefined;
    return { status, code: 'UNKNOWN_ERROR', title, detail: detailForStatus(status) };
}

function fromBody(body: Partial<ApiErrorBody>, fallbackStatus: number): ParsedAPIError {
    const code = body.code ?? 'UNKNOWN_ERROR';
    const status = body.status ?? fallbackStatus;
    return {
        code,
        detail: body.detail || detailForStatus(status),
        status,
        title: body.title || 'Error',
        type: body.type,
        instance: body.instance || 'unknown',
        timestamp: body.timestamp || new Date().toISOString(),
        isValidationError: code === 'VALIDATION_ERROR',
        fieldErrors: flattenFieldErrors(body.errors),
        raw: body,
    };
}

function clientError(
    code: ClientErrorCode | 'UNKNOWN_ERROR',
    title: string,
    detail: string,
    raw: unknown,
): ParsedAPIError {
    return {
        code,
        detail,
        status: 0,
        title,
        instance: 'unknown',
        timestamp: new Date().toISOString(),
        isValidationError: false,
        fieldErrors: {},
        raw,
    };
}

/** An error whose message is written for the user, so it is shown as is. */
export class UserFacingError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'UserFacingError';
    }
}

/** fetch() rejects with a TypeError whose message differs per browser. */
const FETCH_FAILURE_MESSAGE =
    /failed to fetch|networkerror|load failed|network connection was lost|fetch failed|internet connection appears to be offline|could not connect to the server|network error|error in body stream|request timed out|server with the specified hostname could not be found/i;

function isFetchFailure(error: unknown): error is TypeError {
    return error instanceof TypeError && FETCH_FAILURE_MESSAGE.test(error.message);
}

/**
 * Parse an error without reading a response body, so it can be used while rendering. For
 * a thrown `{ response }` without a parsed body only the status is known: use
 * parseAPIError for the backend's message.
 *
 * @param error - Whatever a query or mutation threw: `{ response, error }` from an openapi-fetch
 *   call, the parsed body from openapi-react-query, or a client-side error
 */
export function parseQueryError(error: unknown): ParsedAPIError {
    if (isErrorBody(error)) {
        return fromBody(error, 500);
    }
    if (isThrownApiError(error)) {
        return fromBody(
            isRecord(error.error) ? (error.error as Partial<ApiErrorBody>) : {},
            error.response.status,
        );
    }
    if (error instanceof SessionExpiredException) {
        return clientError('SESSION_EXPIRED', 'Session Expired', error.message, error);
    }
    if (isFetchFailure(error)) {
        return clientError(
            'NETWORK_ERROR',
            'Network Error',
            'Unable to connect to the server. Please check your connection.',
            error,
        );
    }
    if (error instanceof UserFacingError) {
        return clientError('UNKNOWN_ERROR', 'Error', error.message, error);
    }
    return clientError(
        'UNKNOWN_ERROR',
        'Unknown Error',
        'An unknown error occurred',
        error,
    );
}

/**
 * Parse RFC 9457 error response into structured format
 *
 * @param error - Whatever a query or mutation threw: `{ response, error }` from an openapi-fetch
 *   call, the parsed body from openapi-react-query, or a client-side error
 * @returns Parsed error object
 */
export async function parseAPIError(error: unknown): Promise<ParsedAPIError> {
    if (!isThrownApiError(error) || isRecord(error.error)) {
        return parseQueryError(error);
    }
    let body: unknown;
    try {
        body = await error.response.json();
    } catch {
        // Response body empty, not JSON, or already consumed by openapi-fetch
    }
    return fromBody(
        isRecord(body) ? (body as Partial<ApiErrorBody>) : {},
        error.response.status,
    );
}

/** Whether trying again can help: not after a 4xx answer, except 408 and 429. */
export function isRetryableError(error: unknown): boolean {
    const { status } = parseQueryError(error);
    return status < 400 || status >= 500 || status === 408 || status === 429;
}

/**
 * Whether a query's error should take the place of its page: when nothing has loaded,
 * or when the item is gone or no longer readable (404, 403). A failed background
 * refresh of data already on screen keeps the page. Pass `error ?? failureReason` to
 * show the error from the first failed try, while the query retries.
 */
export function isLoadFailure(error: unknown, data: unknown): boolean {
    if (!error) return false;
    if (data === undefined) return true;
    const { status } = parseQueryError(error);
    return status === 403 || status === 404;
}

/** Flatten DRF nested validation errors to Record<string, string[]> */
function flattenFieldErrors(errors: unknown): Record<string, string[]> {
    if (!errors || typeof errors !== 'object') return {};
    const out: Record<string, string[]> = {};
    for (const [key, val] of Object.entries(errors)) {
        if (Array.isArray(val) && val.every((v) => typeof v === 'string')) {
            out[key] = val as string[];
        } else if (Array.isArray(val)) {
            val.forEach((item, i) => {
                if (item && typeof item === 'object') {
                    const nested = flattenFieldErrors(item);
                    for (const [k, v] of Object.entries(nested)) {
                        out[`${key}.${i}.${k}`] = v;
                    }
                }
            });
        } else if (val && typeof val === 'object') {
            const nested = flattenFieldErrors(val);
            for (const [k, v] of Object.entries(nested)) {
                out[`${key}.${k}`] = v;
            }
        }
    }
    return out;
}

const snakeToCamel = (key: string) =>
    key.replace(/_([a-z0-9])/g, (_, char: string) => char.toUpperCase());

/**
 * Shows a validation error's messages under the form fields they belong to. The API names
 * fields in snake_case; `fields` lists the form's own names, matched as is or in camelCase.
 * `prefix` is removed from the API's names first, such as "files." for a settings section.
 * Returns whether every message found a field, so the caller can leave out its own alert.
 */
export function setFormFieldErrors<T extends FieldValues>(
    error: unknown,
    setError: UseFormSetError<T>,
    fields: readonly Path<T>[],
    prefix = '',
): boolean {
    const parsed = parseQueryError(error);
    const entries = Object.entries(parsed.fieldErrors);
    if (!parsed.isValidationError || entries.length === 0) return false;
    let placedAll = true;
    for (const [apiKey, messages] of entries) {
        const key = apiKey.startsWith(prefix) ? apiKey.slice(prefix.length) : null;
        const field =
            key !== null && fields.find((f) => f === key || f === snakeToCamel(key));
        if (field) setError(field, { type: 'server', message: messages.join(' ') });
        else placedAll = false;
    }
    return placedAll;
}

/**
 * Extract success message from API response (RFC 9457-aligned: "detail").
 */
export function getSuccessMessage(data: any): string | undefined {
    if (!data || typeof data !== 'object') return undefined;
    return data.detail;
}
