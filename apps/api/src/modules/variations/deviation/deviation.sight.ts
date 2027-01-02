/**
 * Whom a finding is shown whole to: the client side and the consultants, and anyone else on the
 * contracts it is a party of. Everything that hands out a deviation asks here, so that a company
 * that reads one only because it raised it learns the same of it everywhere.
 */
import type { DeviationStatus } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { contractsOfParticipant } from '../../contracts/index.js';
import { statusShownOutside } from './domain/sight.js';

/** `undefined`: every contract. */
export type WholeContracts = readonly string[] | undefined;

export async function wholeContractsFor(
  tx: TenantTransaction,
  { partyType, participantId }: { partyType: string | undefined; participantId: string },
): Promise<WholeContracts> {
  if (partyType === 'developer' || partyType === 'consultant') return undefined;
  return contractsOfParticipant(tx, participantId);
}

export const seesWhole = (whole: WholeContracts, row: { contractId: string }): boolean =>
  whole === undefined || whole.includes(row.contractId);

export const statusFor = (
  whole: WholeContracts,
  row: { contractId: string; status: string },
): DeviationStatus => {
  const status = row.status as DeviationStatus;
  return seesWhole(whole, row) ? status : statusShownOutside(status);
};
