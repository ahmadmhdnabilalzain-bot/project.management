import {
  DEFAULT_SUBMITTAL_OUTCOME_CODES,
  type SubmittalAction,
  type SubmittalDetail,
  type SubmittalOutcome,
  type SubmittalResponse,
  type SubmittalState,
} from '@pm/contracts';
import { reviewStepsFor } from './domain/review-view.js';
import { actionsFor } from './domain/submittal-actions.js';
import { workMayProceed } from './domain/submittal-state.js';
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

function outcomeOf(state: SubmittalState) {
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
    drawingRef: submittal.drawingRef,
    disciplineCode: submittal.disciplineCode,
    wbsNodeId: submittal.wbsNodeId,
    locationNodeId: submittal.locationNodeId,
    subcontractorOrganisationId: submittal.subcontractorOrgId,
    ownerOrganisationId: submittal.ownerOrgId,
    ownerOrganisationName: submittal.ownerOrgName,
    handlerUserId: submittal.ownerOrgId === viewer.caller.orgId ? submittal.handlerUserId : null,
    reviewSteps: reviewOf(submittal, viewer).map(({ comment: _detailOnly, ...step }) => step),
    actions: actionsOf(submittal, viewer),
    rowVersion: submittal.rowVersion,
    createdAt: submittal.createdAt.toISOString(),
    updatedAt: submittal.updatedAt.toISOString(),
  };
}

export function toSubmittalDetail(submittal: Submittal, viewer: SubmittalViewer): SubmittalDetail {
  return {
    ...toSubmittalResponse(submittal, viewer),
    reviewSteps: reviewOf(submittal, viewer),
    workPackage: submittal.workPackage,
    files: submittal.files.map(({ uploadedOrgId, copyFailureCode, ...file }) => ({
      ...file,
      copyFailureCode: uploadedOrgId === viewer.caller.orgId ? copyFailureCode : null,
    })),
    revisions: submittal.revisions.map((revision) => ({
      id: revision.id,
      revisionNo: revision.revisionNo,
      state: revision.state,
      ...outcomeOf(revision.state),
      submittedAt: revision.submittedAt?.toISOString() ?? null,
    })),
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
    // Read from the engine, which keeps its own trail; a comment is free text and stays there.
    reviewSteps: _review,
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
