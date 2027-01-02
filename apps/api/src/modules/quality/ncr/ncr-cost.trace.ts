/**
 * What the audit log hashes of a cost decision (AC-NC-10). A bare hash of an amount can be guessed
 * by trying amounts, so each report's cost row keeps a random salt that the log never holds.
 * Whoever may read the row can still show what an earlier decision was.
 */
import { randomBytes } from 'node:crypto';
import type { StoredCost } from './ncr-cost.repository.js';

type TracedCost = Pick<
  StoredCost,
  | 'contractId'
  | 'decision'
  | 'noChargeBasis'
  | 'reason'
  | 'estimatedCostMinor'
  | 'currency'
  | 'traceSalt'
>;

export const newTraceSalt = (): string => randomBytes(32).toString('hex');

export const tracedDecision = (cost: TracedCost) => ({
  salt: cost.traceSalt,
  contractId: cost.contractId,
  decision: cost.decision,
  noChargeBasis: cost.noChargeBasis,
  reason: cost.reason,
  // A bigint has no canonical JSON form.
  estimatedCostMinor: cost.estimatedCostMinor === null ? null : cost.estimatedCostMinor.toString(),
  currency: cost.currency,
});
