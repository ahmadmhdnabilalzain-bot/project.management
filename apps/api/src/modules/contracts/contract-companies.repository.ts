/**
 * The names beside the register. A header and its parties are site information that every
 * participant reads, so this adds the company's name and nothing else. It stays apart from the
 * `Contracts` ports, which touch the two contract tables only (AC-CON-12).
 */
import { MAX_CONTRACT_PARTY_CHOICES } from '@pm/contracts';
import type { ContractPartyChoice, ContractPartyView } from '@pm/contracts';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { organisations } from '../../platform/database/schema/organisations.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contractParty } from './persistence/schema.js';

const COMPANY = {
  organisationId: organisations.id,
  organisationName: organisations.legalNameEn,
  organisationNameAr: organisations.legalNameAr,
};

/** The parties of each contract, ordered by role and then by company name. */
export async function companiesOn(
  tx: TenantTransaction,
  contractIds: readonly string[],
): Promise<ReadonlyMap<string, ContractPartyView[]>> {
  const byContract = new Map<string, ContractPartyView[]>();
  if (contractIds.length === 0) return byContract;
  const rows = await tx
    .select({
      contractId: contractParty.contractId,
      participantId: contractParty.participantId,
      role: contractParty.role,
      ...COMPANY,
    })
    .from(contractParty)
    .innerJoin(participants, eq(participants.id, contractParty.participantId))
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(inArray(contractParty.contractId, [...contractIds]))
    .orderBy(asc(contractParty.role), asc(organisations.legalNameEn));
  for (const { contractId, role, ...party } of rows) {
    const parties = byContract.get(contractId) ?? [];
    byContract.set(contractId, parties);
    parties.push({ ...party, role: role as ContractPartyView['role'] });
  }
  return byContract;
}

/** The active companies of one project. Participants are bound by tenant only, so it is named. */
export async function partyChoices(
  tx: TenantTransaction,
  projectId: string,
): Promise<ContractPartyChoice[]> {
  const rows = await tx
    .select({
      participantId: participants.id,
      partyClass: participants.partyClass,
      accessMode: participants.accessMode,
      ...COMPANY,
    })
    .from(participants)
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.status, 'active'),
        isNull(participants.deletedAt),
        isNull(organisations.deletedAt),
      ),
    )
    .orderBy(asc(organisations.legalNameEn), asc(participants.id))
    .limit(MAX_CONTRACT_PARTY_CHOICES);
  return rows as ContractPartyChoice[];
}
