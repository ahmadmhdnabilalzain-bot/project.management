/**
 * Wire shapes of the risk register (`docs/design/commercial.md`). A risk carries no amount: its
 * cost is a shape of its own, answered to the company that owns the risk and to nobody else.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { typedTitle } from '../typed-text.js';
import { RISK_CATEGORIES, RISK_SCALE_MAX, RISK_STATUSES } from './values.js';

export const RISK_LIST_MAX = 200;
export const RISK_TITLE_MAX = 200;
export const RISK_TEXT_MAX = 2000;
export const RISK_SHARE_MAX = 20;
/** Whole fils. The largest amount a risk holds, well inside an exact integer. */
export const RISK_AMOUNT_MAX = 9_000_000_000_000_000;

const title = moneyFreeText(typedTitle(RISK_TITLE_MAX));

/** Controls and hidden direction characters, the line break and the tab apart. */
const UNSEEN_IN_PROSE = /(?![\n\t\u200C\u200E\u200F\u061C])[\p{Cc}\p{Cf}]/u;

/** Several lines of text a person types, with nothing unseen in it and no amount. */
const prose = moneyFreeText(
  z
    .string()
    .trim()
    .min(1)
    .max(RISK_TEXT_MAX)
    .refine((value) => !UNSEEN_IN_PROSE.test(value), 'must not contain hidden characters'),
);
const level = z.int().min(1).max(RISK_SCALE_MAX);

const riskFields = {
  title,
  category: z.enum(RISK_CATEGORIES),
  probability: level,
  impact: level,
  description: prose.optional(),
  mitigation: prose.optional(),
  /** The day the company means to look at the risk again. */
  reviewOn: z.iso.date().optional(),
};

export const createRiskSchema = z.strictObject(riskFields);
export type CreateRisk = z.infer<typeof createRiskSchema>;

/** The whole risk as it should now read: a field left out is cleared. */
export const updateRiskSchema = z.strictObject(riskFields);
export type UpdateRisk = z.infer<typeof updateRiskSchema>;

export const closeRiskSchema = z.strictObject({ note: prose });
export type CloseRisk = z.infer<typeof closeRiskSchema>;

export const shareRiskSchema = z.strictObject({
  /** Every company that reads the risk beside its owner; an empty list keeps it private. */
  organisationIds: z.array(z.uuid()).max(RISK_SHARE_MAX),
});
export type ShareRisk = z.infer<typeof shareRiskSchema>;

const amount = z.int().min(0).max(RISK_AMOUNT_MAX);

export const riskCostInputSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  costImpactMinor: amount,
  contingencyMinor: amount,
});
export type RiskCostInput = z.infer<typeof riskCostInputSchema>;

export const riskCostSchema = riskCostInputSchema.extend({ rowVersion: z.int().min(1) });
export type RiskCost = z.infer<typeof riskCostSchema>;

const company = z.strictObject({
  organisationId: z.uuid(),
  organisationName: z.string(),
  organisationNameAr: z.string().nullable(),
});
export type RiskCompany = z.infer<typeof company>;

export const riskSchema = z.strictObject({
  id: z.uuid(),
  /** Counts per owning company, so that it tells nothing of another company's register. */
  riskNo: z.int().min(1),
  owner: company,
  /** Whether the caller's company owns it. Only the owner changes it. */
  own: z.boolean(),
  title: z.string(),
  category: z.enum(RISK_CATEGORIES),
  probability: level,
  impact: level,
  score: z
    .int()
    .min(1)
    .max(RISK_SCALE_MAX * RISK_SCALE_MAX),
  status: z.enum(RISK_STATUSES),
  reviewOn: z.iso.date().nullable(),
  closedOn: z.iso.date().nullable(),
  rowVersion: z.int().min(1),
});
export type Risk = z.infer<typeof riskSchema>;

export const riskDetailSchema = riskSchema.extend({
  description: z.string().nullable(),
  mitigation: z.string().nullable(),
  closeNote: z.string().nullable(),
  /** The companies it is shared with, told to its owner only; empty to everybody else. */
  sharedWith: z.array(company),
  /** What this person may do to it now. */
  canEdit: z.boolean(),
  canClose: z.boolean(),
});
export type RiskDetail = z.infer<typeof riskDetailSchema>;

export const riskListSchema = z.strictObject({
  items: z.array(riskSchema).max(RISK_LIST_MAX),
  truncated: z.boolean(),
  canCreate: z.boolean(),
  /** The companies the caller's company may share a risk with; empty when it may not write. */
  shareableCompanies: z.array(company),
});
export type RiskList = z.infer<typeof riskListSchema>;
