import { and, eq, isNotNull } from 'drizzle-orm';
import { grtDocumentJobs, grtDocumentRenderJobs } from '../../../platform/database/schema/index.js';
import type { AcrLevel } from '../../../platform/authz/step-up.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DEFAULT_SIGNING_ACR } from '../../signatures/services/decision-signing.js';
import type { FileOfStep, SignatureReadingPort } from '../../signatures/ports.js';
import { hasEnded, mayReadResult } from './domain/review-view.js';
import type { Submittal } from './submittal.model.js';
import { submittalAccess, submittalResourceOf } from './submittal.access.js';
import type { SubmittalRepository } from './submittal.repository.js';
import type { SubmittalReviewRepository } from './submittal-review.repository.js';
import {
  SUBMITTAL_REVISION_RECORD_TYPE,
  submittalReviewSteps,
  submittalRevisions,
} from './submittal.schema.js';

/**
 * How the signatures of a submittal are read: those of the steps whose result the company may
 * read, on the revisions it may see (RULINGS §26).
 */

/** The steps of a submittal whose result this company reads, with the level each one asks. */
export async function readableSteps(
  tx: TenantTransaction,
  reviews: Pick<SubmittalReviewRepository, 'roundsOf'>,
  submittal: Submittal,
  orgId: string,
) {
  const rounds = await reviews.roundsOf(
    tx,
    submittal.revisions.map((revision) => revision.id),
  );
  return new Map(
    submittal.revisions.flatMap((revision) => {
      const steps = rounds.get(revision.id) ?? [];
      const ended = hasEnded(revision.state, steps);
      return steps
        .filter((step) => mayReadResult(step, orgId, ended, steps))
        .map((step) => [step.stepId, { step, revisionNo: revision.revisionNo }] as const);
    }),
  );
}

export const minimumAcrOf = (step: { readonly signatureMinAcr?: AcrLevel | undefined }): AcrLevel =>
  step.signatureMinAcr ?? DEFAULT_SIGNING_ACR;

/** The steps of the revision a file belongs to. */
const stepsHolding = {
  stepId: submittalReviewSteps.workflowStepId,
  recordId: submittalRevisions.submittalId,
};

/** An upload whose canonical copy was signed, and the documents made from a decision. */
async function filesWithHash(
  tx: TenantTransaction,
  { projectId, sha256 }: { readonly projectId: string; readonly sha256: string },
): Promise<FileOfStep[]> {
  const uploads = await tx
    .select({
      ...stepsHolding,
      documentVersionId: grtDocumentJobs.attachmentId,
      copySha256: grtDocumentJobs.resultSha256,
    })
    .from(grtDocumentJobs)
    .innerJoin(submittalRevisions, eq(submittalRevisions.id, grtDocumentJobs.recordId))
    .innerJoin(
      submittalReviewSteps,
      eq(submittalReviewSteps.submittalRevisionId, submittalRevisions.id),
    )
    .where(
      and(
        eq(grtDocumentJobs.projectId, projectId),
        eq(grtDocumentJobs.recordType, SUBMITTAL_REVISION_RECORD_TYPE),
        eq(grtDocumentJobs.sourceSha256, sha256),
        // Only a copy that was made can have been signed.
        isNotNull(grtDocumentJobs.resultSha256),
      ),
    );
  const generated = await tx
    .select({
      stepId: grtDocumentRenderJobs.causeStepId,
      recordId: submittalRevisions.submittalId,
    })
    .from(grtDocumentRenderJobs)
    .innerJoin(submittalRevisions, eq(submittalRevisions.id, grtDocumentRenderJobs.recordId))
    .where(
      and(
        eq(grtDocumentRenderJobs.projectId, projectId),
        eq(grtDocumentRenderJobs.recordType, SUBMITTAL_REVISION_RECORD_TYPE),
        eq(grtDocumentRenderJobs.resultSha256, sha256),
      ),
    );
  return [
    ...uploads.map(({ documentVersionId, copySha256, ...step }) => ({
      ...step,
      relation: 'source' as const,
      // Non-null by the condition above.
      signedAs: { documentVersionId, sha256: copySha256 ?? '' },
    })),
    ...generated.map((row) => ({ ...row, relation: 'generated' as const })),
  ];
}

export function submittalSignatureReading(
  repository: Pick<SubmittalRepository, 'find'>,
  reviews: Pick<SubmittalReviewRepository, 'roundsOf'>,
): SignatureReadingPort {
  return {
    async read(tx, { principal, projectId, recordId }) {
      const submittal = await repository.find(tx, projectId, recordId);
      // A draft has no reference yet, and nothing on it is signed.
      if (submittal?.ref == null || !submittalAccess(principal, projectId).mayView(submittal)) {
        return undefined;
      }
      const readable = await readableSteps(tx, reviews, submittal, principal.orgId);
      return {
        reference: submittal.ref,
        // Reading a record another company owns, as `submittal.access` decides it.
        resource: {
          ...submittalResourceOf(principal, projectId, submittal),
          assignedOrgId: principal.orgId,
        },
        steps: new Map([...readable].map(([stepId, { step }]) => [stepId, minimumAcrOf(step)])),
      };
    },
    filesWithHash,
  };
}
