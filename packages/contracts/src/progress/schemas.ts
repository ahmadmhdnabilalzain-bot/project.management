import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';

/**
 * Wire shapes of the progress commands (design `live-progress-report.md` §9). Percentages travel
 * as integer bp (1 bp = 0.01%); the client never sends a percentage of its own except the
 * `manualBp` of a `manual_percent` leaf.
 */
const MAX_REASON_LENGTH = 500;
const MAX_STEPS = 100;
const BP_FULL = 10_000;

const isoDate = z.iso.date();
const freeText = moneyFreeText(z.string().trim().min(1).max(MAX_REASON_LENGTH));

/** The inputs of one leaf method; exactly the field of the node's method is read. */
const measure = {
  /** `quantity_measured`, `units_complete`: cumulative, in thousandths of the unit. */
  quantityMilli: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  /** `milestone_steps`: ordinals of the completed steps. */
  stepsDone: z.array(z.number().int().min(1)).max(MAX_STEPS).optional(),
  /** `manual_percent`: 0 to 10,000. */
  manualBp: z.number().int().min(0).max(BP_FULL).optional(),
};

export const recordProgressEntrySchema = z.strictObject({
  wbsNodeId: z.uuid(),
  /** The Asia/Dubai date the cumulative value holds at; not in the future. */
  asOfDate: isoDate,
  ...measure,
  /** Required when the claim is below the last certified value. */
  correctionReason: freeText.optional(),
});
export type RecordProgressEntry = z.infer<typeof recordProgressEntrySchema>;

export const verifyProgressEntrySchema = z.strictObject({
  status: z.enum(['accepted', 'adjusted', 'rejected']),
  /** Only with `adjusted`: the consultant's value, in the leaf's own method. */
  ...measure,
  /** Required with `adjusted` and `rejected`. */
  comment: freeText.optional(),
});
export type VerifyProgressEntry = z.infer<typeof verifyProgressEntrySchema>;

export const progressEntrySchema = z.object({
  id: z.uuid(),
  wbsNodeId: z.uuid(),
  asOfDate: isoDate,
  claimedBp: z.number().int().min(0).max(BP_FULL),
  isCorrection: z.boolean(),
  /** For example `PROGRESS_QUANTITY_CAPPED`: the value was stored, capped at 100%. */
  warnings: z.array(z.string()),
  /** The leaf's version, also the `ETag`: send it in `If-Match` to decide on the claim. */
  rowVersion: z.number().int().min(1),
});
export type ProgressEntry = z.infer<typeof progressEntrySchema>;

export const progressVerificationSchema = z.object({
  id: z.uuid(),
  entryId: z.uuid(),
  status: z.enum(['accepted', 'adjusted', 'rejected']),
  /** Null for a rejection. */
  verifiedBp: z.number().int().min(0).max(BP_FULL).nullable(),
  /** The leaf's certified value after this decision; null while nothing was ever certified. */
  certifiedBp: z.number().int().min(0).max(BP_FULL).nullable(),
  /** The leaf's version after this decision, also the `ETag`. */
  rowVersion: z.number().int().min(1),
});
export type ProgressVerification = z.infer<typeof progressVerificationSchema>;
