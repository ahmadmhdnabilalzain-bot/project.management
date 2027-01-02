/** Reads the main contract and the appointments into the issuer rule (`domain/issuer.ts`). */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { contractParties, primaryMainContract } from '../../contracts/index.js';
import type { ProjectCompanies } from '../handover.parties.js';
import { resolveIssuer } from './domain/issuer.js';

export interface TocIssuer {
  readonly kind: 'engineer' | 'employer';
  readonly organisationId: string;
}

export async function issuerOf(
  tx: TenantTransaction,
  companies: ProjectCompanies,
): Promise<TocIssuer | null> {
  const contract = await primaryMainContract(tx);
  const parties = contract === null ? [] : await contractParties(tx, contract.id);
  const holder = (role: string) =>
    parties.find((party) => party.role === role)?.participantId ?? null;
  const issuer = resolveIssuer(contract?.contractForm ?? null, {
    developer: companies.developerParticipant(),
    employer: holder('employer'),
    engineer: holder('engineer'),
  });
  if (issuer === null) return null;
  const organisationId = companies.organisationOf(issuer.participantId);
  return organisationId === null ? null : { kind: issuer.kind, organisationId };
}

/**
 * Who takes the works over: the contractor the primary main contract names. With none recorded,
 * any main contractor of the project.
 */
export async function takingOverContractors(
  tx: TenantTransaction,
  companies: ProjectCompanies,
): Promise<(organisationId: string) => boolean> {
  const contract = await primaryMainContract(tx);
  const parties = contract === null ? [] : await contractParties(tx, contract.id);
  const named = parties
    .filter((party) => party.role === 'contractor')
    .map((party) => companies.organisationOf(party.participantId));
  return (organisationId) =>
    companies.isMainContractor(organisationId) &&
    (named.length === 0 || named.includes(organisationId));
}
