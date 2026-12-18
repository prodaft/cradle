import * as z from 'zod';
import { ViewMode } from './constants';

/** Search params of a note page, shared by the app router and the dock panel router. */
export const noteSearchSchema = z.object({
    heading: z.string().optional(),
    view: z.enum(ViewMode).optional().catch(undefined),
    source: z.boolean().optional(),
    share: z.string().optional(),
});
