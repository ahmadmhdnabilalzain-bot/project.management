/**
 * What other modules ask before a command that a missing approval blocks (design §5.1): a permit
 * submission, the start on site, the completion request and the hand-over. The answer is judged
 * inside the caller's transaction, so it holds for the command it guards.
 */
import {
  AUTHORITY_PROBLEM_CODES,
  type AuthorityGate,
  type AuthorityGateResult,
} from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { countsAsMet } from '../domain/requirement-state.js';
import type { AuthorityRegisterReads } from './authority-register.read.js';

/** As many unmet items as the refusal names; the gate's own route lists all of them. */
const NAMED_IN_REFUSAL = 20;

export class StageGate {
  constructor(private readonly reads: Pick<AuthorityRegisterReads, 'gate'>) {}

  evaluate(
    tx: TenantTransaction,
    projectId: string,
    gate: AuthorityGate,
  ): Promise<AuthorityGateResult> {
    return this.reads.gate(tx, projectId, gate);
  }

  /** Throws `MANDATORY_APPROVAL_MISSING` while the gate is blocked. */
  async assertOpen(tx: TenantTransaction, projectId: string, gate: AuthorityGate): Promise<void> {
    const result = await this.evaluate(tx, projectId, gate);
    if (result.state === 'open') return;
    const unmet = result.items
      .filter((item) => !item.informational && !countsAsMet(item.state))
      .slice(0, NAMED_IN_REFUSAL);
    throw new DomainError(
      AUTHORITY_PROBLEM_CODES.mandatoryApprovalMissing,
      422,
      `A mandatory approval is missing at the gate "${gate}".`,
      { fieldErrors: unmet.map((item) => ({ path: item.requirementKey, message: item.state })) },
    );
  }
}

/** The hand-over's question: the last gate. */
export class HandoverGate {
  constructor(private readonly gates: StageGate) {}

  evaluate(tx: TenantTransaction, projectId: string): Promise<AuthorityGateResult> {
    return this.gates.evaluate(tx, projectId, 'handover');
  }

  assertReady(tx: TenantTransaction, projectId: string): Promise<void> {
    return this.gates.assertOpen(tx, projectId, 'handover');
  }
}
