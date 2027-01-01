/**
 * The acceptance's entry in the contract-date ledger (R-EOT-5), written in the name of the
 * employer's person who accepted: their own seat, as their session has it.
 */
import { type ParticipationRepository, principalFor } from '../../auth-session/index.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { appendAcceptedExtension, type ContractRecords } from '../../contracts/index.js';
import { variationForbidden } from '../variation.errors.js';
import type { AcceptClaimDays } from './eot.workflow.js';

export function claimAcceptance(
  participations: Pick<ParticipationRepository, 'loadParticipation'>,
  ledger: {
    readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
    readonly records: ContractRecords;
  },
): AcceptClaimDays {
  return async (tx, claim, { userId }, daysAccepted) => {
    const seat = await participations.loadParticipation(
      tx,
      claim.tenantId,
      userId,
      claim.projectId,
    );
    const caller = seat === null ? null : principalFor(seat);
    if (seat === null || caller === null) throw variationForbidden();
    await appendAcceptedExtension(
      tx,
      ledger,
      {
        principal: caller.principal,
        projectId: claim.projectId,
        participantId: seat.participantId,
      },
      claim.contractId,
      // The claim's own number: the ledger is read by every party and takes no free text here.
      { eotClaimId: claim.id, daysAccepted, reason: claim.ref ?? claim.id },
    );
  };
}
