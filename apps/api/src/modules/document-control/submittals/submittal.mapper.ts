import {
  DEFAULT_SUBMITTAL_OUTCOME_CODES,
  type SubmittalAction,
  type SubmittalDetail,
  type SubmittalOutcome,
  type SubmittalResponse,
  type SubmittalState,
} from '@pm/contracts';
import { workMayProceed } from './domain/submittal-state.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';

/** Who the response is for: some fields and every action depend on it. */
export interface SubmittalViewer {
  readonly caller: Pick<SubmittalCaller, 'orgId'>;
  readonly access: Pick<SubmittalAccess, 'mayEdit' | 'maySubmit'>;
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

/** Only the commands this API serves. Recall and the rest join with their routes. */
function actionsOf(submittal: Submittal, { access }: SubmittalViewer): SubmittalAction[] {
  if (submittal.state !== 'draft') return [];
  return [
    ...(access.mayEdit(submittal) ? (['edit'] as const) : []),
    // A later revision is sent again on its instance, which arrives with `startRevision`.
    ...(submittal.revisionNo === 1 && access.maySubmit(submittal) ? (['submit'] as const) : []),
  ];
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
    // No chain can be started yet, so no submittal has a review step.
    reviewSteps: [],
    actions: actionsOf(submittal, viewer),
    rowVersion: submittal.rowVersion,
    createdAt: submittal.createdAt.toISOString(),
    updatedAt: submittal.updatedAt.toISOString(),
  };
}

export function toSubmittalDetail(submittal: Submittal, viewer: SubmittalViewer): SubmittalDetail {
  return {
    ...toSubmittalResponse(submittal, viewer),
    files: [...submittal.files],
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
    ...stored
  } = submittal;
  return { ...stored, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() };
}
