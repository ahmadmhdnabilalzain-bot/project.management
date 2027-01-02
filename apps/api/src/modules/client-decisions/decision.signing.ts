/**
 * An approval is a decision only once it is signed (leader ruling, design §3.3). The one general
 * way of signing a decision on a record of the approval engine is not built yet, so an installation
 * refuses every approval. This port is what that way of signing fills.
 */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { signingNotBuilt } from './decision.errors.js';
import type { Decision } from './decision.model.js';

export interface ApprovalSignatures {
  /** Rejects unless this approval carries its signature. */
  assertSigned(tx: TenantTransaction, decision: Decision): Promise<void>;
}

export const DECISION_APPROVAL_SIGNATURES = Symbol('DECISION_APPROVAL_SIGNATURES');

export const UNSIGNED_APPROVALS_REFUSED: ApprovalSignatures = {
  assertSigned: () => Promise.reject(signingNotBuilt()),
};
