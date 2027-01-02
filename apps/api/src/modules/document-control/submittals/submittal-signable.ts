import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { offerOfRevision } from './offer/offer.repository.js';
import { canonicalBytes, type IntentCode } from '@pm/signature-core';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { grtAttachments } from '../../../platform/database/schema/attachments.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { canonicalCopyReadiness } from '../../../platform/documents/jobs/canonical-copy-readiness.js';
import type { SignableRecord, SignableRecordPort } from '../../signatures/ports.js';
import { resubmissionDue } from './domain/resubmission-due.js';
import { isReviewedAsPdf } from './domain/review-files.js';
import { type SubmittalDays, submittalDays } from './submittal-days.js';
import { copiesRefusal } from './submittal-submit.checks.js';
import {
  SUBMITTAL_RECORD_TYPE,
  submittalFiles,
  submittalReviewSteps,
  submittalRevisions,
  submittals,
} from './submittal.schema.js';

/**
 * The act a signer confirms with each outcome. A submittal review offers the four codes of
 * `SUBMITTAL_OUTCOMES` and never `for_information` (design `digital-signatures-basic.md` 4.3).
 */
export const SUBMITTAL_INTENTS: Readonly<Record<WorkflowDecisionOutcome, readonly IntentCode[]>> = {
  approved: ['approve_record'],
  approved_with_comments: ['approve_record'],
  revise_and_resubmit: ['return_record'],
  rejected: ['reject_record'],
  for_information: [],
};

/**
 * The submittal row, which is the record lock of the engine (`SubmittalWorkflow.lockRecord`): with
 * `forUpdate` it is held until the signature and the decision have committed.
 */
async function refOf(tx: TenantTransaction, submittalId: string, forUpdate: boolean) {
  const query = tx
    .select({ ref: submittals.ref })
    .from(submittals)
    .where(and(eq(submittals.id, submittalId), isNull(submittals.deletedAt)));
  const [row] = forUpdate ? await query.for('update') : await query;
  return row?.ref ?? undefined;
}

/** The revision this step reviews; none for a step of another submittal. */
async function revisionOfStep(tx: TenantTransaction, submittalId: string, stepId: string) {
  const [row] = await tx
    .select({ revision: submittalRevisions, stepKey: submittalReviewSteps.stepKey })
    .from(submittalReviewSteps)
    .innerJoin(
      submittalRevisions,
      eq(submittalRevisions.id, submittalReviewSteps.submittalRevisionId),
    )
    .where(
      and(
        eq(submittalReviewSteps.workflowStepId, stepId),
        eq(submittalRevisions.submittalId, submittalId),
        ne(submittalRevisions.state, 'discarded'),
      ),
    );
  return row && { ...row.revision, stepKey: row.stepKey };
}

/**
 * The files as they are signed: a PDF by the hash of its canonical copy (RULINGS §24), anything
 * else by the hash of the upload. `ready` is false while a copy is missing: the original is never
 * signed in its place.
 */
async function filesOf(tx: TenantTransaction, revisionId: string) {
  const rows = await tx
    .select({
      attachmentId: grtAttachments.id,
      sha256: grtAttachments.sha256,
      contentType: grtAttachments.declaredContentType,
      role: submittalFiles.role,
      fileName: grtAttachments.originalFilename,
    })
    .from(submittalFiles)
    .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
    .where(
      and(eq(submittalFiles.submittalRevisionId, revisionId), ne(grtAttachments.status, 'deleted')),
    )
    .orderBy(asc(grtAttachments.id));
  const readiness = await canonicalCopyReadiness(
    tx,
    rows.filter(isReviewedAsPdf).map((row) => row.attachmentId),
  );
  const copies = new Map(
    readiness.answer === 'made'
      ? readiness.copies.map((copy) => [copy.attachmentId, copy.sha256])
      : [],
  );
  const attachments = rows.flatMap(({ attachmentId, sha256, contentType, role }) => {
    // A PDF is signed as its copy only; a drawing file under review as the PDF made of it.
    const signed =
      contentType === 'application/pdf'
        ? copies.get(attachmentId)
        : (copies.get(attachmentId) ?? sha256);
    return signed ? [{ documentVersionId: attachmentId, sha256: signed, role }] : [];
  });
  const fileNames = new Map(rows.map((row) => [row.attachmentId, row.fileName]));
  return {
    attachments,
    fileNames,
    ready: attachments.length === rows.length && readiness.answer === 'made',
    unready: copiesRefusal(readiness),
  };
}

async function assertDateSigned(
  tx: TenantTransaction,
  days: SubmittalDays,
  step: { readonly stepKey: string; readonly outcome: string },
  given: string | undefined,
): Promise<void> {
  const counted = { calendar: await days.calendar(tx), now: days.now() };
  if (resubmissionDue(step, given, counted) !== null && given === undefined) {
    throw new RequestValidationError([{ path: 'resubmissionDueOn', message: 'REQUIRED_TO_SIGN' }]);
  }
}

/** A submittal as a reviewer signs it: the revision under review, its files and what is decided. */
export const signableSubmittalWith = (days: SubmittalDays): SignableRecordPort => ({
  recordType: SUBMITTAL_RECORD_TYPE,
  async load(tx, request) {
    const { recordId, stepId, forUpdate, outcome, commentSha256, resubmissionDueOn } = request;
    if (stepId === null) return undefined;
    const ref = await refOf(tx, recordId, forUpdate);
    const revision = await revisionOfStep(tx, recordId, stepId);
    if (ref === undefined || revision === undefined) return undefined;
    // What is signed names the date it fixes; a signature never covers a date filled in later.
    if (outcome !== null) {
      await assertDateSigned(tx, days, { stepKey: revision.stepKey, outcome }, resubmissionDueOn);
    }
    const { attachments, fileNames, ready, unready } = await filesOf(tx, revision.id);
    const offered = await offerOfRevision(tx, revision.id);
    const signed = {
      revisionNo: revision.revisionNo,
      titleEn: revision.titleEn,
      titleAr: revision.titleAr,
      specSection: revision.specSection,
      countryOfOrigin: revision.countryOfOrigin,
      drawingRef: revision.drawingRef,
      disciplineCode: revision.disciplineCode,
      wbsNodeId: revision.wbsNodeId,
      locationNodeId: revision.locationNodeId,
      subcontractorOrgId: revision.subcontractorOrgId,
      files: attachments,
      outcome,
      commentSha256,
      // Only where there is one, as below.
      ...(revision.sampleDescription === null
        ? {}
        : { sampleDescription: revision.sampleDescription }),
      // Only where there is one, so that what was signed before dates were kept reads as it did.
      ...(resubmissionDueOn === undefined ? {} : { resubmissionDueOn }),
      // What was offered, against which requirements, and what is answered about it.
      ...(offered === null
        ? {}
        : {
            offer: {
              ...offered.offer,
              requirementRevisionId: offered.stored.requirementRevisionId,
            },
          }),
      ...(request.answers === undefined ? {} : { answers: request.answers }),
    };
    return {
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId,
      ref,
      projectId: revision.projectId,
      rowVersion: revision.rowVersion,
      snapshot: canonicalBytes(signed),
      snapshotSchemaVersion: 1,
      attachments,
      shown: {
        revisionNo: revision.revisionNo,
        title: { en: revision.titleEn, ar: revision.titleAr },
        fileNames,
      },
      ...(unready === undefined ? {} : { unready }),
      fullyVisible: true,
      context: {
        workflowInstanceId: revision.workflowInstanceId,
        stepId,
        cycle: revision.workflowCycle,
        outcome,
      },
      // While a copy is missing the submittal accepts no signature at all.
      intents: ready && outcome !== null ? SUBMITTAL_INTENTS[outcome] : [],
    } satisfies SignableRecord;
  },
  async storedFiles(tx, { recordId, stepId }) {
    const revision = await revisionOfStep(tx, recordId, stepId);
    if (revision === undefined) return undefined;
    const { attachments } = await filesOf(tx, revision.id);
    return {
      blobSha256: Object.fromEntries(
        attachments.map((file) => [file.documentVersionId, file.sha256]),
      ),
      currentDocumentVersionIds: attachments.map((file) => file.documentVersionId),
    };
  },
});

/** With the system's clock. */
export const signableSubmittal: SignableRecordPort = signableSubmittalWith(submittalDays());
