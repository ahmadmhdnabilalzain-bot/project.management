import { DRAWING_CONTAINERS, DRAWING_TYPES } from '@pm/contracts';
import { z } from 'zod';

/** The list route's bounds for a search (conventions section 3). */
export const MIN_SEARCH_LENGTH = 2;
export const MAX_SEARCH_LENGTH = 100;

/** The filters live in the address, so a view can be bookmarked and sent. */
const filtersSchema = z.object({
  q: z.string().trim().min(1).max(MAX_SEARCH_LENGTH).optional().catch(undefined),
  disciplineCode: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/)
    .optional()
    .catch(undefined),
  drawingType: z.enum(DRAWING_TYPES).optional().catch(undefined),
  container: z.enum(DRAWING_CONTAINERS).optional().catch(undefined),
});
export type RegisterFilters = z.infer<typeof filtersSchema>;

/** Anything in the address that is not a filter value is ignored, not sent to the server. */
export function readFilters(search: unknown): RegisterFilters {
  const parsed = filtersSchema.safeParse(search);
  const entries = Object.entries(parsed.data ?? {}).filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries);
}
