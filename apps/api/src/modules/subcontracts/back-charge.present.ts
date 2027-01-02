/** A back-charge as it is answered. */
import type { BackChargeSummary } from '@pm/contracts';
import type { backCharge } from './persistence/schema.js';

export type BackChargeRow = typeof backCharge.$inferSelect;

export const summaryOf = (row: BackChargeRow): BackChargeSummary => ({
  id: row.id,
  ref: row.ref,
  status: row.status as BackChargeSummary['status'],
  cause: row.cause,
  amountMinor: row.amountMinor,
  agreedAmountMinor: row.agreedAmountMinor,
  currency: row.currency,
  responseDueOn: row.responseDueOn,
});
