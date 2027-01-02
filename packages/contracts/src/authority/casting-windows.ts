import { z } from 'zod';

/**
 * How long a passed inspection lets an element be cast (design
 * `authority-approvals-and-inspections.md` §2.6.5). A late pour is recorded and flagged, never
 * refused.
 */
export const CASTING_WINDOW_STATES = ['open', 'expired', 'cast', 'superseded'] as const;

export const castingWindowSchema = z.strictObject({
  id: z.uuid(),
  inspectionId: z.uuid(),
  inspectionRef: z.string(),
  locationNodeId: z.uuid(),
  wbsNodeId: z.uuid().nullable(),
  validFrom: z.iso.datetime(),
  /** The first instant after the window. */
  validUntil: z.iso.datetime(),
  windowDays: z.int(),
  state: z.enum(CASTING_WINDOW_STATES),
  castOn: z.iso.date().nullable(),
  castAfterWindow: z.boolean(),
  /** To send back as `If-Match` when the pour is recorded. */
  rowVersion: z.int(),
  mayRecordCast: z.boolean(),
});
export type CastingWindow = z.infer<typeof castingWindowSchema>;

export const castingWindowListSchema = z.strictObject({
  items: z.array(castingWindowSchema),
  nextCursor: z.string().nullable(),
});
export type CastingWindowList = z.infer<typeof castingWindowListSchema>;

export const listCastingWindowsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(2000).optional(),
});
export type ListCastingWindowsQuery = z.infer<typeof listCastingWindowsQuerySchema>;

export const castingWindowCastSchema = z.strictObject({ castOn: z.iso.date() });
export type CastingWindowCast = z.infer<typeof castingWindowCastSchema>;
