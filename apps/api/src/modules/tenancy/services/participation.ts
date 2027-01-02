import type { Participation } from '@pm/contracts';
import type { ParticipantRow } from '../repositories/project-setup.repository.js';

/** An appointment as the set-up screens read it. */
export const toParticipation = (
  row: ParticipantRow,
  waitingFor: Participation['waitingFor'],
): Participation => ({
  waitingFor,
  participantId: row.id,
  organisationId: row.organisationId,
  organisationName: row.organisationName,
  organisationNameAr: row.organisationNameAr,
  partyType: row.partyType as Participation['partyType'],
  status: row.status as Participation['status'],
  isHost: row.isHost,
  shortCode: row.shortCode,
  statusReason: row.statusReason,
});
