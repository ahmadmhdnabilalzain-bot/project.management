/**
 * Who a fine's amount is granted to, and who reads the scanned notice, which states it (L-061):
 * the client itself, the main contractor that hosted the visit and the penalised company, each
 * only with a login. A consultant never does, and neither do the client's PMC or cost consultant,
 * in line with who reads a price elsewhere.
 */
import { PARTY_TYPE_CATALOGUE, type PartyType } from '@pm/contracts';

export interface ProjectParty {
  readonly organisationId: string;
  readonly partyType: PartyType;
  readonly hasLogin: boolean;
}

const neverReadsMoney = (partyType: PartyType): boolean =>
  PARTY_TYPE_CATALOGUE[partyType].class === 'consultant' ||
  partyType === 'pmc' ||
  partyType === 'cost_consultant';

export function amountParties(
  parties: readonly ProjectParty[],
  hostOrgId: string,
  penalisedOrgIds: readonly string[],
): string[] {
  const barred = new Set(
    parties.filter((p) => neverReadsMoney(p.partyType)).map((p) => p.organisationId),
  );
  const named = new Set([hostOrgId, ...penalisedOrgIds]);
  const granted = parties.filter(
    (p) =>
      p.hasLogin &&
      !barred.has(p.organisationId) &&
      (p.partyType === 'developer' || named.has(p.organisationId)),
  );
  return [...new Set(granted.map((p) => p.organisationId))];
}
