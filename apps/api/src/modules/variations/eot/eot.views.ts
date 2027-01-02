/** The wire form of a claim. It has no field that could hold a price. */
import type { EotAction, EotClaim, EotClaimDetail } from '@pm/contracts';
import { actionsOf } from './domain/lifecycle.js';
import type { StoredClaim, StoredLink } from './eot.repository.js';

export function toClaim(row: StoredClaim): EotClaim {
  return {
    id: row.id,
    contractId: row.contractId,
    ref: row.ref,
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    status: row.status as EotClaim['status'],
    causeParty: row.causeParty as EotClaim['causeParty'],
    neutralCause: row.neutralCause as EotClaim['neutralCause'],
    daysClaimed: row.daysClaimed,
    hasCost: row.hasCost,
    raisedByOrganisationId: row.raisedByOrgId,
    createdAt: row.createdAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    rowVersion: row.rowVersion,
  };
}

/** `mayAct` says which of the status's steps the caller's company and role allow. */
export function toClaimDetail(
  row: StoredClaim,
  links: readonly StoredLink[],
  mayAct: (action: EotAction) => boolean,
): EotClaimDetail {
  return {
    ...toClaim(row),
    noticeServedOn: row.noticeServedOn,
    noticeServedTo: row.noticeServedTo as EotClaimDetail['noticeServedTo'],
    noticeClauseRef: row.noticeClauseRef,
    entitlementClauseRef: row.entitlementClauseRef,
    climaticDataRef: row.climaticDataRef,
    ownerAcceptanceRequired: row.ownerAcceptanceRequired,
    variationLinks: links.map(({ variationId, relation }) => ({
      variationId,
      relation: relation as EotClaimDetail['variationLinks'][number]['relation'],
    })),
    actions: actionsOf(row.status as EotClaim['status']).filter(mayAct),
  };
}
