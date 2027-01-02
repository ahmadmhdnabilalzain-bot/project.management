import { z } from 'zod';

/**
 * `authority.clock.casting_window` (authority design §2.6.5): how long a passed inspection lets the
 * element be cast. The number of days and the inspection types that open a window are rule data;
 * business code holds neither. A jurisdiction without the entry has no casting window.
 */
export const CASTING_WINDOW_KEY = 'authority.clock.casting_window';

export const castingWindowEntrySchema = z.strictObject({
  schema: z.literal(1),
  title: z.strictObject({ en: z.string().min(1), ar: z.string().min(1).nullable() }),
  /** UAE calendar days after the day of the result; the last of them still counts. */
  days: z.number().int().positive().max(90),
  inspectionTypes: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/u)).min(1),
});
export type CastingWindowEntry = z.infer<typeof castingWindowEntrySchema>;
