/**
 * The transmittals of a submittal's chain (design 02 §2.8): one for each time it passes to another
 * company, written in the transaction of the hand-off and as the company that passes it on.
 */
import { and, asc, eq, ne } from 'drizzle-orm';
import {
  grtAttachments,
  participants,
  submittalFiles,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { HookCause } from '../../platform/workflow/ports.js';
import { openedHandOff, returnHandOffs, type HandOff } from '../transmittals/domain/hand-off.js';
import type { TransmittalIssuer, TransmittalItem } from '../transmittals/transmittal.issuer.js';
import { SUBMITTAL_REVISION_RECORD_TYPE, submittalReviewSteps } from './submittal.schema.js';

/** The revision under review, as the workflow reads it. */
export interface HandedRevision {
  readonly tenantId: string;
  readonly projectId: string;
  readonly revisionId: string;
  readonly revisionNo: number;
  /** The company that submitted it. */
  readonly ownerOrgId: string;
}

interface ReviewStep {
  readonly stepId: string;
  readonly stageIndex: number;
  readonly organisationId: string;
  readonly codeLetter: string | null;
}

interface At {
  readonly revision: HandedRevision;
  readonly cycle: number;
  readonly cause: HookCause;
}

export class SubmittalTransmittals {
  constructor(private readonly issuer: Pick<TransmittalIssuer, 'issueAutomatic'>) {}

  /** A step opened for a company: a submission, a forward, or back to the submitter. */
  async stepOpened(
    tx: TenantTransaction,
    at: At & { readonly stepId: string; readonly stageIndex: number; readonly toOrgId: string },
  ): Promise<void> {
    const steps = await reviewSteps(tx, at.revision.revisionId);
    const handOff = openedHandOff({
      submitterOrgId: at.revision.ownerOrgId,
      previousStepOrgId: previousCompany(steps, at.stageIndex),
      openedOrgId: at.toOrgId,
    });
    if (handOff !== null) await this.issue(tx, at, handOff, at.stepId);
  }

  /**
   * A decision ended the round: back to who sent the document to the deciding step, and to who
   * submitted it. Nothing follows the submitter's own step: it was told when the step opened.
   */
  async roundEnded(tx: TenantTransaction, at: At & { readonly decidedStepId: string }) {
    const steps = await reviewSteps(tx, at.revision.revisionId);
    const decided = steps.find((step) => step.stepId === at.decidedStepId);
    if (decided === undefined) throw new Error(`No review step ${at.decidedStepId}.`);
    const submitterOrgId = at.revision.ownerOrgId;
    if (decided.organisationId === submitterOrgId) return;
    const handOffs = returnHandOffs({
      submitterOrgId,
      senderOrgId: previousCompany(steps, decided.stageIndex) ?? submitterOrgId,
      decidingOrgId: decided.organisationId,
    });
    for (const handOff of handOffs) await this.issue(tx, at, handOff, 'end');
  }

  private async issue(
    tx: TenantTransaction,
    { revision, cycle, cause }: At,
    handOff: HandOff,
    stepRef: string,
  ): Promise<void> {
    const participantId = await participantOf(tx, revision.projectId, handOff.toOrgId);
    await this.issuer.issueAutomatic(
      tx,
      cause.kind === 'person' ? { userId: cause.userId } : 'system',
      {
        ...handOff,
        tenantId: revision.tenantId,
        projectId: revision.projectId,
        subject: { submittalRevisionId: revision.revisionId },
        cycle,
        stepRef,
        ...(stepRef === 'end' ? {} : { workflowStepId: stepRef }),
        items: await filesOf(tx, revision),
        recipients: [{ participantId, orgId: handOff.toOrgId, kind: 'to' }],
      },
    );
  }
}

/** The company of the nearest stage before this one; null for the first stage. */
const previousCompany = (steps: readonly ReviewStep[], stageIndex: number): string | null =>
  steps.filter((step) => step.stageIndex < stageIndex).at(-1)?.organisationId ?? null;

/** By stage, and within one the oldest first: a recalled round's rows stay behind the later ones. */
function reviewSteps(tx: TenantTransaction, revisionId: string): Promise<ReviewStep[]> {
  return tx
    .select({
      stepId: submittalReviewSteps.workflowStepId,
      stageIndex: submittalReviewSteps.stageIndex,
      organisationId: submittalReviewSteps.organisationId,
      codeLetter: submittalReviewSteps.codeLetter,
    })
    .from(submittalReviewSteps)
    .where(eq(submittalReviewSteps.submittalRevisionId, revisionId))
    .orderBy(asc(submittalReviewSteps.stageIndex), asc(submittalReviewSteps.createdAt));
}

/** The files the revision holds now, as they were uploaded. */
async function filesOf(
  tx: TenantTransaction,
  { revisionId, revisionNo }: HandedRevision,
): Promise<TransmittalItem[]> {
  const files = await tx
    .select({ id: grtAttachments.id, sha256: grtAttachments.sha256 })
    .from(submittalFiles)
    .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
    .where(
      and(eq(submittalFiles.submittalRevisionId, revisionId), ne(grtAttachments.status, 'deleted')),
    )
    .orderBy(asc(grtAttachments.id));
  // A submitted file has been read and hashed; one without a hash was never accepted.
  return files.flatMap(({ id, sha256 }) =>
    sha256 === null
      ? []
      : [
          {
            recordType: SUBMITTAL_REVISION_RECORD_TYPE,
            recordId: revisionId,
            documentVersionId: id,
            revisionRef: String(revisionNo),
            fileSha256: sha256,
          },
        ],
  );
}

async function participantOf(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<string> {
  const [row] = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(and(eq(participants.projectId, projectId), eq(participants.organisationId, orgId)));
  if (row === undefined) throw new Error(`Company ${orgId} is not on project ${projectId}.`);
  return row.id;
}
