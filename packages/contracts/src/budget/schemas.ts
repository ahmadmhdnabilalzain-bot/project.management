/**
 * Wire shapes of cost codes and budget (`docs/design/commercial.md`). All of it is the money of one
 * company: no route answers it to anybody else.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { typedTitle } from '../typed-text.js';
import {
  BUDGET_ALLOCATIONS_MAX,
  BUDGET_AMOUNT_MAX,
  BUDGET_LIST_MAX,
  BUDGET_NAME_MAX,
  COST_CODE_PATTERN,
} from './values.js';

const amount = z.int().min(0).max(BUDGET_AMOUNT_MAX);
const currency = z.string().regex(/^[A-Z]{3}$/);

const codeFields = {
  code: z.string().trim().toUpperCase().regex(COST_CODE_PATTERN),
  name: moneyFreeText(typedTitle(BUDGET_NAME_MAX)),
  budgetMinor: amount,
  /** What the code is expected to cost in all when the work is done. Left out while unknown. */
  forecastMinor: amount.optional(),
};

export const createCostCodeSchema = z.strictObject({ ...codeFields, currency });
export type CreateCostCode = z.infer<typeof createCostCodeSchema>;

/** The whole code as it should now read: a forecast left out is cleared. */
export const updateCostCodeSchema = z.strictObject(codeFields);
export type UpdateCostCode = z.infer<typeof updateCostCodeSchema>;

const allocation = z.strictObject({ contractId: z.uuid(), amountMinor: amount.min(1) });

/** Every contract committed on the code; one left out is no longer committed on it. */
export const putCommitmentsSchema = z.strictObject({
  allocations: z
    .array(allocation)
    .max(BUDGET_ALLOCATIONS_MAX)
    .refine(
      (rows) => new Set(rows.map((row) => row.contractId)).size === rows.length,
      'a contract is named once',
    )
    .refine(
      (rows) => rows.reduce((sum, row) => sum + row.amountMinor, 0) <= BUDGET_AMOUNT_MAX,
      'too large in all',
    ),
});
export type PutCommitments = z.infer<typeof putCommitmentsSchema>;

export const createdCostCodeSchema = z.strictObject({ id: z.uuid() });
export type CreatedCostCode = z.infer<typeof createdCostCodeSchema>;

const contractRef = {
  contractId: z.uuid(),
  reference: z.string(),
  title: z.string().nullable(),
};

export const costCodeSchema = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  budgetMinor: z.int(),
  forecastMinor: z.int().nullable(),
  /** The sum of the allocations. */
  committedMinor: z.int(),
  /** Forecast less committed; negative when more is committed than forecast. */
  toCompleteMinor: z.int().nullable(),
  allocations: z.array(z.strictObject({ ...contractRef, amountMinor: z.int() })),
  rowVersion: z.int().min(1),
});
export type CostCode = z.infer<typeof costCodeSchema>;

export const budgetSchema = z.strictObject({
  /** `null` until the first cost code is recorded. */
  currency: currency.nullable(),
  items: z.array(costCodeSchema).max(BUDGET_LIST_MAX),
  totals: z.strictObject({
    budgetMinor: z.int(),
    committedMinor: z.int(),
    /** Over the codes that have a forecast. */
    forecastMinor: z.int(),
    codesWithoutForecast: z.int(),
  }),
  canEdit: z.boolean(),
  /** The contracts the company is the employer of; empty to a reader who may not write. */
  contractChoices: z.array(z.strictObject(contractRef)),
});
export type Budget = z.infer<typeof budgetSchema>;
