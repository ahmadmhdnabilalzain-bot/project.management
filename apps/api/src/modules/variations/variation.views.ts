/** The wire form of a register row. It has no field that could hold a price. */
import type { Variation, VariationAction, VariationDetail } from '@pm/contracts';
import { actionsOf } from './domain/lifecycle.js';
import type { StoredVariation } from './variation.repository.js';

export function toVariation(row: StoredVariation): Variation {
  return {
    id: row.id,
    contractId: row.contractId,
    ref: row.ref,
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    origin: row.origin as Variation['origin'],
    cause: row.cause as Variation['cause'],
    status: row.status as Variation['status'],
    hasCost: row.hasCost,
    timeEffectDaysClaimed: row.timeEffectDaysClaimed,
    affectsCompletion: row.affectsCompletion,
    disciplineCode: row.disciplineCode,
    locationNodeId: row.locationNodeId,
    ownerApprovalRequired: row.ownerApprovalRequired,
    raisedByOrganisationId: row.raisedByOrgId,
    createdAt: row.createdAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    rowVersion: row.rowVersion,
  };
}

/** `mayAct` says which of the status's steps the caller's role allows. */
export function toVariationDetail(
  row: StoredVariation,
  mayAct: (action: VariationAction) => boolean,
  openStep: VariationDetail['openStep'],
  mayReadPrice: boolean,
): VariationDetail {
  const { awarenessDate, earlyWarningServedOn, earlyWarningServedTo } = row;
  return {
    ...toVariation(row),
    description: row.description,
    lang: row.lang as VariationDetail['lang'],
    earlyWarning:
      awarenessDate === null || earlyWarningServedOn === null || earlyWarningServedTo === null
        ? null
        : {
            awarenessDate,
            servedOn: earlyWarningServedOn,
            servedTo: earlyWarningServedTo as 'employer' | 'engineer' | 'both',
          },
    actions: actionsOf(row.status as Variation['status'], row).filter(mayAct),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    openStep,
    mayReadPrice,
  };
}
