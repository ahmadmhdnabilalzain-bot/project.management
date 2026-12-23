import type { RfiDetail, RfiResponse } from '@pm/contracts';
import { actionsFor, isOverdue, positionOf } from './domain/rfi-rules.js';
import type { Rfi, RfiAccess, RfiEntry } from './rfi.model.js';

export interface RfiViewer {
  readonly access: RfiAccess;
  readonly now: Date;
}

export function toRfiResponse(rfi: Rfi, { access, now }: RfiViewer): RfiResponse {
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
    overdue: !rfi.toBeSentAgain && isOverdue(rfi.state, rfi.dueOn, now),
    toBeSentAgain: rfi.toBeSentAgain,
    pausedDays: rfi.pausedDays,
    criticalPath: rfi.criticalPath,
    blockedDescription: rfi.blockedDescription,
    blockedFrom: rfi.blockedFrom,
    // Whether it costs time or money, never how much: that is all a request holds.
    costImpact: rfi.costImpact,
    timeImpact: rfi.timeImpact,
    sentAt: rfi.sentAt?.toISOString() ?? null,
    answeredAt: rfi.answeredAt?.toISOString() ?? null,
    closedAt: rfi.closedAt?.toISOString() ?? null,
    voidReason: rfi.voidReason,
    rowVersion: rfi.rowVersion,
    actions: actionsFor(positionOf(rfi), {
      mayEdit: access.mayEdit(rfi),
      maySubmit: access.maySubmit(rfi),
      mayClose: access.mayClose(rfi),
      mayRespond: access.mayRespond(rfi),
      mayReopen: access.mayReopen(rfi),
    }),
    createdAt: rfi.createdAt.toISOString(),
    updatedAt: rfi.updatedAt.toISOString(),
  };
}

export const toRfiDetail = (
  rfi: Rfi,
  entries: readonly RfiEntry[],
  viewer: RfiViewer,
  answerFilesRecordId: string | null = null,
): RfiDetail => ({
  ...toRfiResponse(rfi, viewer),
  answerFilesRecordId,
  entries: entries.map(({ orgId, createdAt, ...entry }) => ({
    ...entry,
    organisationId: orgId,
    createdAt: createdAt.toISOString(),
  })),
});
