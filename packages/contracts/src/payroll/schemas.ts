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
  actions: z.object({
    calculate: z.boolean(),
    submit: z.boolean(),
    approve: z.boolean(),
    return: z.boolean(),
  }),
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

/** The kinds of allowance a wage may carry; `@pm/payroll` calculates with the same list. */
export const PAY_ALLOWANCE_KINDS = [
  'housing',
  'conveyance',
  'medical',
  'passage',
  'other',
] as const;
export type PayAllowanceKind = (typeof PAY_ALLOWANCE_KINDS)[number];

/** Far above any monthly wage; it keeps sums of a company's month inside safe integers. */
export const MAX_WAGE_FILS = 100_000_000_00;
export const MIN_DAILY_MINUTES = 60;
export const MAX_DAILY_MINUTES = 720;
export const MAX_UNPAID_BREAK_MINUTES = 180;

const wageFils = z.int().min(0).max(MAX_WAGE_FILS);

export const payWageSchema = z.strictObject({
  basicFils: wageFils.min(1),
  allowancesFils: z.partialRecord(z.enum(PAY_ALLOWANCE_KINDS), wageFils),
});
export type PayWage = z.infer<typeof payWageSchema>;

const termsShape = {
  /** `YYYY-MM`: terms change at the start of a month, so that no month is split. */
  effectiveMonth: payMonthParamSchema,
  /** First day of service. */
  startDate: z.iso.date(),
  /** Last day of service; `null` while it goes on. */
  endDate: z.iso.date().nullable(),
  /** Normal minutes of a working day in the contract. */
  dailyMinutes: z.int().min(MIN_DAILY_MINUTES).max(MAX_DAILY_MINUTES),
  /** The weekly rest day, ISO: 1 is Monday, 7 is Sunday. */
  restDay: z.int().min(1).max(7),
  shiftWorker: z.boolean(),
  /** Taken off a stretch over five hours with no recorded break. Zero: breaks are clocked. */
  unpaidBreakMinutes: z.int().min(0).max(MAX_UNPAID_BREAK_MINUTES),
};

export const savePayProfileSchema = z
  .strictObject({
    ...termsShape,
    wage: payWageSchema,
    /** The revision the caller saw; `null` for a worker with no profile yet. */
    expectedRevision: z.int().positive().nullable(),
  })
  .refine((terms) => terms.endDate === null || terms.endDate >= terms.startDate, {
    path: ['endDate'],
  });
export type SavePayProfile = z.infer<typeof savePayProfileSchema>;

export const payProfileSchema = z.object({
  ...termsShape,
  revision: z.int().positive(),
  /** `null` once the person's key was destroyed. */
  wage: payWageSchema.nullable(),
});
export type PayProfile = z.infer<typeof payProfileSchema>;

export const payPersonSchema = z.object({
  workerId: z.uuid(),
  fullName: z.string(),
  /** The newest terms, or `null` while none were entered: the person is on no pay run. */
  profile: payProfileSchema.nullable(),
});
export type PayPerson = z.infer<typeof payPersonSchema>;

export const payProfilePageSchema = z.object({
  items: z.array(payPersonSchema),
  nextCursor: z.string().nullable(),
  /** Whether the caller may add or change terms. */
  mayEdit: z.boolean(),
});
export type PayProfilePage = z.infer<typeof payProfilePageSchema>;

export const payProfileQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAY_LINE_LIMIT).default(DEFAULT_PAY_LINE_LIMIT),
  cursor: z.uuid().optional(),
});
export type PayProfileQuery = z.infer<typeof payProfileQuerySchema>;

export const calculatePayRunSchema = z.strictObject({
  /** Ramadan dates that touch the month, as announced; empty when none do. */
  ramadan: z
    .array(
      z
        .strictObject({ from: z.iso.date(), to: z.iso.date() })
        .refine((range) => range.to >= range.from, { path: ['to'] }),
    )
    .max(2),
  /** The version of the run the figures replace; `null` while the month has none. */
  expectedRowVersion: z.int().positive().nullable(),
});
export type CalculatePayRun = z.infer<typeof calculatePayRunSchema>;
