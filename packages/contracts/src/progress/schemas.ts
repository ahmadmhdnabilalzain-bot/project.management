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

const bp = z.number().int().min(0).max(BP_FULL).nullable();

/**
 * The figures of a node, certified first: it is the headline, claimed is the contractor's own
 * statement. `null` means not available, never zero.
 */
export const progressFiguresSchema = z.object({
  certifiedBp: bp,
  claimedBp: bp,
  plannedBp: bp,
  /** Certified minus planned, in basis points of the whole. Negative is behind. */
  svPoints: z.number().int().min(-BP_FULL).max(BP_FULL).nullable(),
  adherenceBp: z.number().int().min(0).nullable(),
  band: z.enum(['on_track', 'at_risk', 'late']).nullable(),
});
export type ProgressFigures = z.infer<typeof progressFiguresSchema>;

const nodeName = {
  wbsNodeId: z.uuid(),
  code: z.string(),
  /** The name as written, and the Arabic one where the node has it. Never translated by machine. */
  name: z.string(),
  nameAr: z.string().nullable(),
};

export const progressOverviewSchema = z.object({
  asOf: z.iso.date(),
  ...progressFiguresSchema.shape,
  weightSetVersion: z.number().int().min(1).nullable(),
  baselineVersion: z.number().int().min(1).nullable(),
  packages: z.array(z.object({ ...nodeName, ...progressFiguresSchema.shape })),
});
export type ProgressOverview = z.infer<typeof progressOverviewSchema>;

/** One week of the S-curve. A figure is null where it is not known, never a made-up zero. */
export const progressSeriesWeekSchema = z.strictObject({
  /** The Friday that closes the week; the point of the running week is the data date itself. */
  weekEnding: z.iso.date(),
  certifiedBp: bp.nullable(),
  claimedBp: bp.nullable(),
  plannedBp: bp.nullable(),
  /** Certified minus planned, in hundredths of a percentage point of the scope. */
  svPoints: z.number().int().min(-10_000).max(10_000).nullable(),
});

export const progressSeriesSchema = z.strictObject({
  /** `project` or the code of a work package. */
  scope: z.string(),
  dataDate: z.iso.date(),
  weightSetVersion: z.number().int().min(1).nullable(),
  baselineVersion: z.number().int().min(1).nullable(),
  /** When the newest stored row behind the curve was built. */
  computedAt: z.iso.datetime().nullable(),
  weeks: z.array(progressSeriesWeekSchema).max(520),
});
export type ProgressSeries = z.infer<typeof progressSeriesSchema>;

export const progressSeriesQuerySchema = z.strictObject({
  scope: z.string().min(1).max(64).optional(),
});
export type ProgressSeriesQuery = z.infer<typeof progressSeriesQuerySchema>;

export const progressNodeSchema = z.object({
  ...nodeName,
  hasChildren: z.boolean(),
  weightBp: bp,
  ...progressFiguresSchema.shape,
  /** The claim a decision would be made on. */
  claimedEntryId: z.uuid().nullable(),
  /** The leaf's version: send it in `If-Match` with that decision. */
  rowVersion: z.number().int().min(1).nullable(),
});

export const progressNodePageSchema = z.object({
  data: z.array(progressNodeSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type ProgressNodePage = z.infer<typeof progressNodePageSchema>;

export const progressOverviewQuerySchema = z.strictObject({
  /** The claim side accepts no date before 2000 either. */
  asOf: z.iso
    .date()
    .refine((date) => date >= '2000-01-01', 'TOO_SMALL')
    .optional(),
});
export type ProgressOverviewQuery = z.infer<typeof progressOverviewQuerySchema>;

export const progressNodesQuerySchema = z.strictObject({
  parentId: z.uuid().optional(),
  cursor: z.string().max(2048, 'CURSOR_INVALID').optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ProgressNodesQuery = z.infer<typeof progressNodesQuerySchema>;
