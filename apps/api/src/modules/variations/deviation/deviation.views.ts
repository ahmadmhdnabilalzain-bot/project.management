/** The wire form of a register row. It has no field that could hold an amount. */
import type { Deviation, DeviationDetail, DeviationRegisterAction } from '@pm/contracts';
import type { StoredDeviation } from './deviation.repository.js';

export function toDeviation(row: StoredDeviation): Deviation {
  return {
    id: row.id,
    contractId: row.contractId,
    ref: row.ref,
    sourceKind: row.sourceKind as Deviation['sourceKind'],
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    category: row.category as Deviation['category'],
    severity: row.severity as Deviation['severity'],
    status: row.status as Deviation['status'],
    hasCost: row.hasCost,
    affectsAuthorityApproval: row.affectsAuthorityApproval,
    ownerApprovalRequired: row.ownerApprovalRequired,
    specSectionRef: row.specSectionRef,
    disciplineCode: row.disciplineCode,
    locationNodeId: row.locationNodeId,
    raisedByOrganisationId: row.raisedByOrgId,
    createdAt: row.createdAt.toISOString(),
    rowVersion: row.rowVersion,
  };
}

export function toDeviationDetail(
  row: StoredDeviation,
  actions: readonly DeviationRegisterAction[],
  openStep: DeviationDetail['openStep'],
): DeviationDetail {
  return {
    ...toDeviation(row),
    description: row.description,
    lang: row.lang as DeviationDetail['lang'],
    actions: [...actions],
    openStep,
  };
}
