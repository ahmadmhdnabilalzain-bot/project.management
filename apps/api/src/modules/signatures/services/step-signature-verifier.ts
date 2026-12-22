import { safeParseStatement } from '@pm/signature-core';
import { eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SignatureCheck } from '../../platform/workflow/domain/state.js';
import type { SignatureVerifier } from '../../platform/workflow/ports.js';
import { FRESHNESS_SECONDS } from '../domain/commit-checks.js';
import { databaseNow } from '../signature-commit.repository.js';
import { grtSignatureEvent } from '../signature-evidence.schema.js';
import { SignatureRefusedError } from '../signature.errors.js';

/**
 * The workflow engine's `SignatureVerifier`: a decision may carry a signature only when it is the
 * actor's own, was made for this step of this cycle, and is fresh. Its statement is what was
 * sealed, and the database holds the columns to it. One signature serves one decision: the engine
 * keeps a unique index for that.
 */
export class StepSignatureVerifier implements SignatureVerifier {
  async verify(tx: TenantTransaction, check: SignatureCheck): Promise<void> {
    const [event] = await tx
      .select({
        signerUserId: grtSignatureEvent.signerUserId,
        signedAt: grtSignatureEvent.signedAt,
        statement: grtSignatureEvent.statement,
      })
      .from(grtSignatureEvent)
      .where(eq(grtSignatureEvent.id, check.signatureEventId));
    if (event?.signerUserId !== check.actorId) throw refused();
    const age = (await databaseNow(tx)).getTime() - event.signedAt.getTime();
    if (age > FRESHNESS_SECONDS * 1000 || !signedFor(event.statement, check)) throw refused();
  }
}

function signedFor(statement: Buffer, check: SignatureCheck): boolean {
  const parsed = safeParseStatement(JSON.parse(statement.toString('utf8')));
  if (!parsed.ok) return false;
  const { workflowInstanceId, stepId, cycle } = parsed.statement.context;
  return (
    workflowInstanceId === check.instanceId && stepId === check.stepId && cycle === check.cycle
  );
}

/** One answer for every reason, so that a caller learns nothing about another's signature. */
const refused = (): SignatureRefusedError =>
  new SignatureRefusedError('referenceInvalid', 'This signature cannot sign this decision.');
