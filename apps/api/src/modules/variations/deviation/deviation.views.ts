/** The wire form of a register row. It has no field that could hold an amount. */
import type { Deviation, DeviationDetail, DeviationRegisterAction } from '@pm/contracts';
import type { StoredDeviation } from './deviation.repository.js';
import { statusShownOutside } from './domain/sight.js';

/** `whole` is false for a company that reads the finding only because it raised it. */
export function toDeviation(row: StoredDeviation, whole: boolean): Deviation {
  const status = row.status as Deviation['status'];
  return {
    id: row.id,
    contractId: row.contractId,
    ref: row.ref,
    sourceKind: row.sourceKind as Deviation['sourceKind'],
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    category: row.category as Deviation['category'],
    severity: row.severity as Deviation['severity'],
    status: whole ? status : statusShownOutside(status),
    hasCost: whole && row.hasCost,
    affectsAuthorityApproval: row.affectsAuthorityApproval,
    ownerApprovalRequired: whole ? row.ownerApprovalRequired : null,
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
  whole: boolean,
): DeviationDetail {
  return {
    ...toDeviation(row, whole),
    description: row.description,
    lang: row.lang as DeviationDetail['lang'],
    actions: [...actions],
    // The open step says how far the decision has come.
    openStep: whole ? openStep : null,
  };
}
