import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { type IntentCode, safeParseStatement } from '@pm/signature-core';
import { eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SignatureCheck } from '../../platform/workflow/domain/state.js';
import type { SignatureVerifier } from '../../platform/workflow/ports.js';
import { FRESHNESS_SECONDS } from '../domain/commit-checks.js';
import { databaseNow } from '../signature-commit.repository.js';
import { grtSignatureEvent } from '../signature-evidence.schema.js';
import { SignatureRefusedError } from '../signature.errors.js';

/** What a person may have confirmed for each outcome they can decide. */
export const INTENTS_FOR: Readonly<Record<WorkflowDecisionOutcome, readonly IntentCode[]>> = {
  approved: ['approve_record', 'certify', 'countersign', 'authorise_permit'],
  approved_with_comments: ['approve_record', 'certify', 'countersign', 'authorise_permit'],
  revise_and_resubmit: ['return_record'],
  rejected: ['reject_record'],
  // Neither approves nor rejects: only the acts that vouch for the review.
  for_information: ['certify', 'countersign'],
};

/**
 * The workflow engine's `SignatureVerifier`: a decision may carry a signature only when it is the
 * actor's own, made for the company they decide for, a signature (not an acknowledgement or a
 * stamp) for this step, cycle and outcome, and fresh. Its statement is what was sealed, and the
 * database holds the columns to it. One signature serves one decision: the engine keeps a unique
 * index for that.
 */
export class StepSignatureVerifier implements SignatureVerifier {
  async verify(tx: TenantTransaction, check: SignatureCheck): Promise<void> {
    const [event] = await tx
      .select({
        signerUserId: grtSignatureEvent.signerUserId,
        signerOrganisationId: grtSignatureEvent.signerOrganisationId,
        signedAt: grtSignatureEvent.signedAt,
        statement: grtSignatureEvent.statement,
      })
      .from(grtSignatureEvent)
      .where(eq(grtSignatureEvent.id, check.signatureEventId));
    if (
      event?.signerUserId !== check.actorId ||
      event.signerOrganisationId !== check.actorOrganisationId
    ) {
      throw refused();
    }
    const age = (await databaseNow(tx)).getTime() - event.signedAt.getTime();
    if (age > FRESHNESS_SECONDS * 1000 || !signedFor(event.statement, check)) throw refused();
  }
}

function signedFor(statement: Buffer, check: SignatureCheck): boolean {
  const parsed = safeParseStatement(JSON.parse(statement.toString('utf8')));
  if (!parsed.ok || parsed.statement.kind !== 'signature') return false;
  const { context, intent } = parsed.statement;
  return (
    parsed.statement.signer.actingForUserId === check.actingForId &&
    context.workflowInstanceId === check.instanceId &&
    context.stepId === check.stepId &&
    context.cycle === check.cycle &&
    context.outcome === check.outcome &&
    INTENTS_FOR[check.outcome].includes(intent.code)
  );
}

/** One answer for every reason, so that a caller learns nothing about another's signature. */
const refused = (): SignatureRefusedError =>
  new SignatureRefusedError('referenceInvalid', 'This signature cannot sign this decision.');
