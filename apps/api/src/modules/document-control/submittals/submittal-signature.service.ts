import type { SubmittalSignature } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import type { SignatureHistory } from '../../signatures/services/signature-history.js';
import { DEFAULT_SIGNING_ACR } from '../../signatures/services/decision-signing.js';
import { isSubmittalOutcome, hasEnded, mayReadResult } from './domain/review-view.js';
import { notFound } from './submittal.errors.js';
import type { SubmittalAccess, SubmittalCaller } from './submittal.model.js';
import type { SubmittalRepository } from './submittal.repository.js';
import type { SubmittalReviewRepository } from './submittal-review.repository.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';

/**
 * The signatures a company may read on a submittal: those of the steps whose result it may read,
 * on the revisions it may see (RULINGS §26).
 */
export class SubmittalSignatureService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: Pick<SubmittalRepository, 'find'>,
    private readonly reviews: Pick<SubmittalReviewRepository, 'roundsOf'>,
    private readonly history: Pick<SignatureHistory, 'of'>,
  ) {}

  async list(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    submittalId: string,
  ): Promise<SubmittalSignature[]> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.database.withScope(scope, async (tx) => {
      const submittal = await this.repository.find(tx, projectId, submittalId);
      if (submittal === null || !access.mayView(submittal)) throw notFound();
      const rounds = await this.reviews.roundsOf(
        tx,
        submittal.revisions.map((revision) => revision.id),
      );
      const readable = new Map(
        submittal.revisions.flatMap((revision) =>
          (rounds.get(revision.id) ?? [])
            .filter((step) =>
              mayReadResult(
                step,
                caller.orgId,
                hasEnded(revision.state, rounds.get(revision.id) ?? []),
              ),
            )
            .map((step) => [step.stepId, { step, revisionNo: revision.revisionNo }] as const),
        ),
      );
      const signatures = await this.history.of(tx, {
        recordType: SUBMITTAL_RECORD_TYPE,
        recordId: submittal.id,
        organisationId: caller.orgId,
        steps: new Map(
          [...readable].map(([stepId, { step }]) => [
            stepId,
            step.signatureMinAcr ?? DEFAULT_SIGNING_ACR,
          ]),
        ),
      });
      return signatures.map((signature) => {
        const known = readable.get(signature.stepId);
        if (known === undefined || !isSubmittalOutcome(signature.outcome)) {
          throw new Error(`Signature ${signature.signatureId} does not fit its review step.`);
        }
        return {
          signatureId: signature.signatureId,
          stepId: signature.stepId,
          revisionNo: known.revisionNo,
          outcome: signature.outcome,
          signerName: signature.signerName,
          roleKey: signature.roleKey,
          organisationId: signature.signerOrganisationId,
          organisationName: known.step.organisationName,
          signedAt: signature.signedAt.toISOString(),
          verdict: signature.verdict,
        };
      });
    });
  }
}
