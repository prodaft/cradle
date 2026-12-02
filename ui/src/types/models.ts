import type { components } from '@services/openapi/schema';

export type FileReferenceWithNote = components['schemas']['FileReferenceWithNote'];

/**
 * A generic select option used in form dropdowns.
 */
export interface SelectOption<T = string> {
    value: T;
    label: string;
}
