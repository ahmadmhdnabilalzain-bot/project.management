import type { RfiDetail, RfiResponse } from '@pm/contracts';
import { actionsFor, isOverdue } from './domain/rfi-rules.js';
import type { Rfi, RfiAccess, RfiEntry } from './rfi.model.js';

export interface RfiViewer {
  readonly access: RfiAccess;
  readonly orgId: string;
  readonly now: Date;
}

export function toRfiResponse(rfi: Rfi, { access, orgId, now }: RfiViewer): RfiResponse {
  // What it costs in time or money is for the two companies; who only reads is not told.
  const isParty = orgId === rfi.ownerOrgId || orgId === rfi.addressedOrgId;
  return {
    id: rfi.id,
    reference: rfi.ref,
    state: rfi.state,
    subject: rfi.subject,
    question: rfi.question,
    lang: rfi.lang,
    disciplineCode: rfi.disciplineCode,
    locationNodeId: rfi.locationNodeId,
    ownerOrganisationId: rfi.ownerOrgId,
    addressedOrganisationId: rfi.addressedOrgId,
    subcontractorOrganisationId: rfi.subcontractorOrgId,
    ownerOrganisationName: rfi.ownerOrgName,
    addressedOrganisationName: rfi.addressedOrgName,
    subcontractorOrganisationName: rfi.subcontractorOrgName,
    place: rfi.place,
    drawingRef: rfi.drawingRef,
    specSection: rfi.specSection,
    answerDays: rfi.answerDays,
    dueDate: rfi.dueOn,
    overdue: isOverdue(rfi.state, rfi.dueOn, now),
    pausedDays: rfi.pausedDays,
    criticalPath: rfi.criticalPath,
    blockedDescription: rfi.blockedDescription,
    blockedFrom: rfi.blockedFrom,
    costImpact: isParty ? rfi.costImpact : null,
    timeImpact: isParty ? rfi.timeImpact : null,
    sentAt: rfi.sentAt?.toISOString() ?? null,
    answeredAt: rfi.answeredAt?.toISOString() ?? null,
    closedAt: rfi.closedAt?.toISOString() ?? null,
    voidReason: rfi.voidReason,
    rowVersion: rfi.rowVersion,
    actions: actionsFor(
      { state: rfi.state, clarificationAsked: rfi.clarificationAskedAt !== null },
      {
        mayEdit: access.mayEdit(rfi),
        maySubmit: access.maySubmit(rfi),
        mayClose: access.mayClose(rfi),
        mayRespond: access.mayRespond(rfi),
      },
    ),
    createdAt: rfi.createdAt.toISOString(),
    updatedAt: rfi.updatedAt.toISOString(),
  };
}

export const toRfiDetail = (
  rfi: Rfi,
  entries: readonly RfiEntry[],
  viewer: RfiViewer,
): RfiDetail => ({
  ...toRfiResponse(rfi, viewer),
  entries: entries.map(({ orgId, createdAt, ...entry }) => ({
    ...entry,
    organisationId: orgId,
    createdAt: createdAt.toISOString(),
  })),
});
