/** Shapes of the routes of a pay run, shared by the API and the web. Amounts are whole fils. */
import { z } from 'zod';
import { typedTitle } from '../typed-text.js';

export const PAY_RUN_STATUSES = [
  'draft',
  'calculated',
  'in_review',
  'approved',
  'submitted',
  'accepted',
  'closed',
] as const;
export type PayRunStatus = (typeof PAY_RUN_STATUSES)[number];

export const PAY_LINE_STATUSES = ['ready', 'blocked'] as const;
export type PayLineStatus = (typeof PAY_LINE_STATUSES)[number];

export const DEFAULT_PAY_LINE_LIMIT = 50;
export const MAX_PAY_LINE_LIMIT = 200;
export const MAX_RETURN_REASON = 500;

const fils = z.int().nonnegative();

export const payPartSchema = z.object({
  code: z.string(),
  effect: z.enum(['earning', 'reduction']),
  fils,
  minutes: fils.optional(),
  days: z.number().nonnegative().optional(),
});

export const payLineFiguresSchema = z.object({
  /** Why the line is blocked, as codes of the calculation. */
  blockers: z.array(z.string()),
  /** Limits the line passes or meets, as codes of the calculation. */
  warnings: z.array(z.string()),
  parts: z.array(payPartSchema),
  grossFils: fils,
  deductionFils: fils,
  netFils: z.int().nullable(),
});

export const payRunLineSchema = z.object({
  workerId: z.uuid(),
  fullName: z.string(),
  status: z.enum(PAY_LINE_STATUSES),
  /** `null` once the person's key was destroyed: the figures can never be read again. */
  figures: payLineFiguresSchema.nullable(),
});
export type PayRunLine = z.infer<typeof payRunLineSchema>;

export const payRunSchema = z.object({
  month: z.string(),
  status: z.enum(PAY_RUN_STATUSES),
  rowVersion: z.int(),
  /** False while a figure of the rules is unchecked by a professional. */
  rulesVerified: z.boolean(),
  returnReason: z.string().nullable(),
  lineCount: z.int().nonnegative(),
  blockedCount: z.int().nonnegative(),
  /** What the caller may do now; the server checks again when asked. */
  actions: z.object({ submit: z.boolean(), approve: z.boolean(), return: z.boolean() }),
});
export type PayRun = z.infer<typeof payRunSchema>;

export const payRunPageSchema = payRunSchema.extend({
  lines: z.array(payRunLineSchema),
  page: z.object({ limit: z.int(), nextCursor: z.string().nullable() }),
});
export type PayRunPage = z.infer<typeof payRunPageSchema>;

export const payMonthParamSchema = z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/);

export const payRunQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAY_LINE_LIMIT).default(DEFAULT_PAY_LINE_LIMIT),
  /** The last worker of the page before. */
  cursor: z.uuid().optional(),
});
export type PayRunQuery = z.infer<typeof payRunQuerySchema>;

export const returnPayRunSchema = z.strictObject({ reason: typedTitle(MAX_RETURN_REASON) });
export type ReturnPayRun = z.infer<typeof returnPayRunSchema>;
