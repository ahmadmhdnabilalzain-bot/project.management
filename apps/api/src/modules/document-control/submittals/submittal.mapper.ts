import type { SubmittalResponse } from './submittal.contract.js';
import type { Submittal } from './submittal.model.js';

export function toSubmittalResponse(submittal: Submittal): SubmittalResponse {
  return {
    id: submittal.id,
    ref: submittal.ref,
    kind: submittal.kind,
    state: submittal.state,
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
    handlerUserId: submittal.handlerUserId,
    rowVersion: submittal.rowVersion,
    createdAt: submittal.createdAt.toISOString(),
    updatedAt: submittal.updatedAt.toISOString(),
  };
}
