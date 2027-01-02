/** The wire shape of a stored record, with the subcontract's reference its number is shown beside. */
import type { SubcontractVariation } from '@pm/contracts';
import type { ContractHeader } from '../../contracts/index.js';
import type { StoredSubcontractVariation } from './subcontract.repository.js';

export const toWire = (
  row: StoredSubcontractVariation,
  { reference }: Pick<ContractHeader, 'reference'>,
): SubcontractVariation => ({
  id: row.id,
  contractId: row.contractId,
  ref: row.ref,
  contractReference: reference,
  titleEn: row.titleEn,
  titleAr: row.titleAr,
  description: row.description,
  lang: row.lang as SubcontractVariation['lang'],
  origin: row.origin as SubcontractVariation['origin'],
  cause: row.cause as SubcontractVariation['cause'],
  status: row.status as SubcontractVariation['status'],
  timeEffectDaysClaimed: row.timeEffectDaysClaimed,
  createdAt: row.createdAt.toISOString(),
  rowVersion: row.rowVersion,
});
