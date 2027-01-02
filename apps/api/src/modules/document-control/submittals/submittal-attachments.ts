import { and, eq, isNull, ne } from 'drizzle-orm';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import type { Database } from '../../../platform/database/database.js';
import {
  grtAttachments,
  grtDocumentRenderJobs,
  locationNodes,
  submittalFiles,
} from '../../../platform/database/schema/index.js';
import { DXF_CONTENT_TYPE } from '../../../platform/documents/jobs/request-drawing-conversion.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { hasEnded, mayReadResult } from './domain/review-view.js';
import type { SubmittalState } from './domain/submittal-state.js';
import { consultantReviewersOf } from './submittal-cad-readers.js';
import { setAsideFiles } from './submittal-file.repository.js';
import { SubmittalReviewRepository } from './submittal-review.repository.js';
import {
  SUBMITTAL_REVISION_RECORD_TYPE,
  submittalReviewSteps,
  submittalRevisions,
  submittals,
} from './submittal.schema.js';

/**
 * The revision a file hangs on, as far as row security lets the bound company see it. A discarded
 * draft and a deleted submittal have no files to show. `lock` holds the revision row until the
 * transaction ends, so that a submit and an upload cannot pass each other.
 */
async function fileParent(
  tx: TenantTransaction,
  projectId: string,
  revisionId: string,
  { lock }: { lock: boolean },
) {
  const query = tx
    .select({
      ownerOrgId: submittalRevisions.ownerOrgId,
      state: submittalRevisions.state,
      disciplineCode: submittalRevisions.disciplineCode,
      locationNodeId: submittalRevisions.locationNodeId,
      createdBy: submittalRevisions.createdBy,
    })
    .from(submittalRevisions)
    .innerJoin(
      submittals,
      and(
        eq(submittals.tenantId, submittalRevisions.tenantId),
        eq(submittals.id, submittalRevisions.submittalId),
        isNull(submittals.deletedAt),
      ),
    )
    .where(
      and(
        eq(submittalRevisions.projectId, projectId),
        eq(submittalRevisions.id, revisionId),
        ne(submittalRevisions.state, 'discarded'),
      ),
    );
  const [row] = lock ? await query.for('update', { of: submittalRevisions }) : await query;
  return row;
}

async function locationPathOf(tx: TenantTransaction, nodeId: string | null) {
  if (nodeId === null) return null;
  const [node] = await tx
    .select({ path: locationNodes.path })
    .from(locationNodes)
    .where(eq(locationNodes.id, nodeId));
  return node?.path ?? null;
}

/** True for a drawing under review, uploaded as CAD, that this company reads only as its PDF. */
async function isCadKeptFrom(tx: TenantTransaction, fileId: string, orgId: string) {
  const [anothers] = await tx
    .select({ revisionId: submittalFiles.submittalRevisionId })
    .from(grtAttachments)
    .innerJoin(submittalFiles, eq(submittalFiles.attachmentId, grtAttachments.id))
    .innerJoin(submittalRevisions, eq(submittalRevisions.id, submittalFiles.submittalRevisionId))
    .where(
      and(
        eq(grtAttachments.id, fileId),
        // A hand-over moves the revision, never who uploaded its files.
        ne(submittalRevisions.ownerOrgId, orgId),
        eq(grtAttachments.declaredContentType, DXF_CONTENT_TYPE),
        eq(submittalFiles.role, 'primary'),
        ne(grtAttachments.uploadedOrgId, orgId),
      ),
    );
  if (anothers === undefined) return false;
  const consultants = await consultantReviewersOf(tx, [anothers.revisionId]);
  return !(consultants.get(anothers.revisionId) ?? []).includes(orgId);
}

/**
 * Files on a submittal revision (spec 02 R-24). The record type is the revision, so each round
 * keeps its own files and a company reads only those of a revision it was granted. Only the owning
 * company adds one, and only while the revision is a draft.
 */
export function submittalRevisionFiles(database: Database): AttachableRecordType {
  return {
    recordType: SUBMITTAL_REVISION_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'submittal:view',
    parentWritePermission: 'submittal:edit',
    // What is reviewed, stamped and signed is the copy, not the upload (RULINGS §19).
    canonicalCopy: true,
    drawingConversion: true,
    resolve: async ({ tenantId, projectId, partyOrgId }: RecordScope, revisionId) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const row = await fileParent(tx, projectId, revisionId, { lock: false });
        if (row === undefined) return undefined;
        const locationPath = await locationPathOf(tx, row.locationNodeId);
        return {
          tenantId,
          projectId,
          id: revisionId,
          ownerOrgId: row.ownerOrgId,
          // The company sees the row only because it holds a grant on it. Adding is still the
          // owner's alone: `admitFile` names the owner.
          assignedOrgId: partyOrgId,
          ...(row.createdBy === null ? {} : { createdBy: row.createdBy }),
          ...(row.disciplineCode === null ? {} : { discipline: row.disciplineCode }),
          ...(locationPath === null ? {} : { locationPath }),
        };
      });
    },
    // A review sheet says what its step's result says, so it is read by who is told the result.
    mayReadFile: async ({ tenantId, projectId, partyOrgId }: RecordScope, fileId) => {
      if (partyOrgId === undefined) return false;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        if (await isCadKeptFrom(tx, fileId, partyOrgId)) return false;
        const [sheet] = await tx
          .select({
            stepKey: submittalReviewSteps.stepKey,
            organisationId: submittalReviewSteps.organisationId,
            stageIndex: submittalReviewSteps.stageIndex,
            revisionId: submittalRevisions.id,
            state: submittalRevisions.state,
          })
          .from(grtDocumentRenderJobs)
          .leftJoin(
            submittalReviewSteps,
            eq(submittalReviewSteps.workflowStepId, grtDocumentRenderJobs.causeStepId),
          )
          .leftJoin(submittalRevisions, eq(submittalRevisions.id, grtDocumentRenderJobs.recordId))
          .where(eq(grtDocumentRenderJobs.resultAttachmentId, fileId));
        if (sheet === undefined) return true;
        const { stepKey, organisationId, stageIndex, revisionId, state } = sheet;
        if (stepKey === null || organisationId === null || stageIndex === null) return false;
        if (revisionId === null || state === null) return false;
        const rounds = await new SubmittalReviewRepository().roundsOf(tx, [revisionId]);
        const round = rounds.get(revisionId) ?? [];
        const ended = hasEnded(state as SubmittalState, round);
        return mayReadResult({ stepKey, organisationId, stageIndex }, partyOrgId, ended, round);
      });
    },
    // A file taken off a handed-over draft is read by nobody (`domain/draft-files.ts`).
    withheldFiles: async ({ tenantId, projectId, partyOrgId }: RecordScope, revisionId) => {
      if (partyOrgId === undefined) return [];
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const row = await fileParent(tx, projectId, revisionId, { lock: false });
        if (row === undefined) return [];
        return setAsideFiles(tx, { id: revisionId, ownerOrgId: row.ownerOrgId });
      });
    },
    admitFile: async (tx, { projectId, recordId }) => {
      const row = await fileParent(tx, projectId, recordId, { lock: true });
      return row === undefined
        ? undefined
        : { ownerOrgId: row.ownerOrgId, open: row.state === 'draft' };
    },
  };
}
