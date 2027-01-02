import {
  DEFAULT_SUBMITTAL_OUTCOME_CODES,
  type SubmittalAction,
  type SubmittalDetail,
  type SubmittalOutcome,
  type SubmittalResponse,
  type SubmittalRevisionDetail,
  type SubmittalState,
} from '@pm/contracts';
import { reviewSheetsFor, reviewStepsFor, stampedFilesFor } from './domain/review-view.js';
import { actionsFor } from './domain/submittal-actions.js';
import { workMayProceed } from './domain/submittal-state.js';
import { answersTheContractor } from './domain/review-chain.js';
import { positionOf } from './submittal-position.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';

/** Who the response is for: some fields and every action depend on it. */
export interface SubmittalViewer {
  readonly caller: Pick<SubmittalCaller, 'orgId' | 'userId'>;
  readonly access: Pick<
    SubmittalAccess,
    'mayEdit' | 'maySubmit' | 'mayClose' | 'mayCreate' | 'mayDecide'
  >;
}

function reviewOf(submittal: Submittal, { caller, access }: SubmittalViewer) {
  return reviewStepsFor(
    submittal.reviewSteps,
    { ...caller, may: (permission) => access.mayDecide(submittal, permission) },
    submittal,
  );
}

const OUTCOME_OF_STATE: Readonly<Partial<Record<SubmittalState, SubmittalOutcome>>> = {
  approved: 'approved',
  approved_with_comments: 'approved_with_comments',
  returned: 'revise_and_resubmit',
  rejected: 'rejected',
};

export function outcomeOf(state: SubmittalState) {
  const outcome = OUTCOME_OF_STATE[state] ?? null;
  return {
    outcome,
    outcomeCode: outcome === null ? null : DEFAULT_SUBMITTAL_OUTCOME_CODES[outcome],
  };
}

function actionsOf(submittal: Submittal, { caller, access }: SubmittalViewer): SubmittalAction[] {
  return actionsFor(positionOf(submittal), {
    userId: caller.userId,
    mayEdit: access.mayEdit(submittal),
    maySubmit: access.maySubmit(submittal),
    mayClose: access.mayClose(submittal),
    mayCreate: access.mayCreate(submittal),
  });
}

export function toSubmittalResponse(
  submittal: Submittal,
  viewer: SubmittalViewer,
): SubmittalResponse {
  return {
    id: submittal.id,
    ref: submittal.ref,
    kind: submittal.kind,
    state: submittal.state,
    workMayProceed: workMayProceed(submittal.state),
    ...outcomeOf(submittal.state),
    revisionId: submittal.revisionId,
    revisionNo: submittal.revisionNo,
    titleEn: submittal.titleEn,
    titleAr: submittal.titleAr,
    specSection: submittal.specSection,
    countryOfOrigin: submittal.countryOfOrigin,
    sampleDescription: submittal.sampleDescription,
    proposedAs: submittal.proposedAs,
    companyName: submittal.companyName,
    tradeLicenceNo: submittal.tradeLicenceNo,
    companyClassification: submittal.companyClassification,
    approvedActivities: submittal.approvedActivities,
    companyReferences: submittal.companyReferences,
    municipalityNote: submittal.municipalityNote,
    activityNodeId: submittal.activityNodeId,
    drawingRef: submittal.drawingRef,
    disciplineCode: submittal.disciplineCode,
    wbsNodeId: submittal.wbsNodeId,
    locationNodeId: submittal.locationNodeId,
    subcontractorOrganisationId: submittal.subcontractorOrgId,
    ownerOrganisationId: submittal.ownerOrgId,
    ownerOrganisationName: submittal.ownerOrgName,
    handlerUserId: submittal.ownerOrgId === viewer.caller.orgId ? submittal.handlerUserId : null,
    reviewDueOn: submittal.reviewDueOn,
    resubmissionDueOn: toldDate(submittal.state, submittal.resubmissionDueOn),
    reviewSteps: reviewOf(submittal, viewer).map(({ comment: _detailOnly, ...step }) => step),
    actions: actionsOf(submittal, viewer),
    rowVersion: submittal.rowVersion,
    createdAt: submittal.createdAt.toISOString(),
    updatedAt: submittal.updatedAt.toISOString(),
  };
}

/**
 * The files as one company reads them, by the record and by one of its revisions: who uploaded a
 * file never leaves, and why its copy was refused goes only to the company that did.
 */
function filesFor(submittal: Submittal, { caller, access }: SubmittalViewer) {
  return submittal.files.map(({ uploadedOrgId, copyFailureCode, drawing, ...file }) => {
    const isOwn = uploadedOrgId === caller.orgId;
    return {
      ...file,
      copyFailureCode: isOwn ? copyFailureCode : null,
      ...(drawing === undefined
        ? {}
        : {
            drawing: {
              ...drawing,
              failureCode: isOwn ? drawing.failureCode : null,
              mayDownloadSource: isOwn || submittal.cadReaderOrgIds.includes(caller.orgId),
              mayConfirm:
                isOwn &&
                submittal.state === 'draft' &&
                access.mayEdit(submittal) &&
                drawing.status === 'ready' &&
                drawing.confirmedAt === null,
            },
          }),
    };
  });
}

/**
 * While one of two parallel reviews is still open, a date the other has fixed says what it answered,
 * so nobody is told it before the round ends (RULINGS §26). A revision that was sent back keeps that
 * state when withdrawn, so one that reads `withdrawn` never had its round end.
 */
const toldDate = (state: Submittal['state'], date: string | null): string | null =>
  state === 'in_review' || state === 'withdrawn' ? null : date;

/** The reviewer still to answer is offered the date already fixed, which is theirs to keep to. */
function proposedDateFor(submittal: Submittal, { caller }: SubmittalViewer): string | null {
  const reviews = submittal.reviewSteps.some(
    (step) =>
      step.status === 'open' &&
      step.organisationId === caller.orgId &&
      answersTheContractor(step.stepKey),
  );
  const kept = reviews ? submittal.keptResubmissionOn : undefined;
  return kept ?? submittal.proposedResubmissionOn ?? null;
}

export function toSubmittalDetail(submittal: Submittal, viewer: SubmittalViewer): SubmittalDetail {
  return {
    ...toSubmittalResponse(submittal, viewer),
    reviewSteps: reviewOf(submittal, viewer),
    workPackage: submittal.workPackage,
    proposedResubmissionOn: proposedDateFor(submittal, viewer),
    files: filesFor(submittal, viewer),
    reviewSheets: reviewSheetsFor(submittal.reviewSheets, viewer.caller.orgId),
    stampedFiles: stampedFilesFor(submittal.reviewSheets, viewer.caller.orgId),
    revisions: submittal.revisions.map((revision) => ({
      id: revision.id,
      revisionNo: revision.revisionNo,
      state: revision.state,
      ...outcomeOf(revision.state),
      submittedAt: revision.submittedAt?.toISOString() ?? null,
      reviewDueOn: revision.reviewDueOn,
      resubmissionDueOn: toldDate(revision.state, revision.resubmissionDueOn),
    })),
  };
}

/** One revision as it was sent and answered. `submittal` is the record as of that revision. */
export function toRevisionDetail(
  submittal: Submittal,
  viewer: SubmittalViewer,
): SubmittalRevisionDetail {
  return {
    id: submittal.revisionId,
    submittalId: submittal.id,
    revisionNo: submittal.revisionNo,
    state: submittal.state,
    ...outcomeOf(submittal.state),
    submittedAt:
      submittal.revisions
        .find((revision) => revision.id === submittal.revisionId)
        ?.submittedAt?.toISOString() ?? null,
    reviewDueOn: submittal.reviewDueOn,
    resubmissionDueOn: toldDate(submittal.state, submittal.resubmissionDueOn),
    titleEn: submittal.titleEn,
    titleAr: submittal.titleAr,
    specSection: submittal.specSection,
    countryOfOrigin: submittal.countryOfOrigin,
    sampleDescription: submittal.sampleDescription,
    proposedAs: submittal.proposedAs,
    companyName: submittal.companyName,
    tradeLicenceNo: submittal.tradeLicenceNo,
    companyClassification: submittal.companyClassification,
    approvedActivities: submittal.approvedActivities,
    companyReferences: submittal.companyReferences,
    municipalityNote: submittal.municipalityNote,
    activityNodeId: submittal.activityNodeId,
    drawingRef: submittal.drawingRef,
    disciplineCode: submittal.disciplineCode,
    wbsNodeId: submittal.wbsNodeId,
    locationNodeId: submittal.locationNodeId,
    subcontractorOrganisationId: submittal.subcontractorOrgId,
    files: filesFor(submittal, viewer),
    reviewSteps: reviewOf(submittal, viewer),
  };
}

/** What the audit chain keeps: stored values only, plain so it can be hashed canonically. */
export function toAuditSnapshot(submittal: Submittal) {
  const {
    createdAt,
    updatedAt,
    revisions: _revisions,
    ownerOrgName: _name,
    locationPath: _path,
    workPackage: _package,
    files,
    // Derived from the grants, which have their own entries.
    sharedOutside: _shared,
    // Read from the engine, which keeps its own trail; a comment is free text and stays there.
    reviewSteps: _review,
    // Made later, by the worker, with an audit entry of its own.
    reviewSheets: _sheets,
    ...stored
  } = submittal;
  return {
    ...stored,
    // What each file is, not how far its copy has come.
    files: files.map(({ attachmentId, role }) => ({ attachmentId, role })),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}
