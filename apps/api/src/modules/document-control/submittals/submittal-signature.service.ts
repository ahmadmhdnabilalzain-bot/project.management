import type { SubmittalSignature } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import type { SignatureHistory } from '../../signatures/services/signature-history.js';
import { isSubmittalOutcome } from './domain/review-view.js';
import { minimumAcrOf, readableSteps } from './submittal-signature.reading.js';
import { notFound } from './submittal.errors.js';
import type { SubmittalAccess, SubmittalCaller } from './submittal.model.js';
import type { SubmittalRepository } from './submittal.repository.js';
import type { SubmittalReviewRepository } from './submittal-review.repository.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';

/** The signatures a company may read on a submittal (`submittal-signature.reading.ts`). */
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
      const readable = await readableSteps(tx, this.reviews, submittal, caller.orgId);
      const signatures = await this.history.of(tx, {
        recordType: SUBMITTAL_RECORD_TYPE,
        recordId: submittal.id,
        organisationId: caller.orgId,
        steps: new Map([...readable].map(([stepId, { step }]) => [stepId, minimumAcrOf(step)])),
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
