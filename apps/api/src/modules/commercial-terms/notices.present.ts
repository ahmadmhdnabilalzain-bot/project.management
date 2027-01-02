import type { Notice, NoticeCompany } from '@pm/contracts';
import type { ContractPartyView } from '@pm/contracts';
import type { contractNotice } from './persistence/schema.js';

export type NoticeRow = typeof contractNotice.$inferSelect;

export const noticeCompany = (party: ContractPartyView): NoticeCompany => ({
  participantId: party.participantId,
  name: party.organisationName,
  nameAr: party.organisationNameAr,
});

/** What the register says of the notice's contract. */
export interface NoticeContract {
  readonly reference: string;
  readonly parties: readonly ContractPartyView[];
}

export function presentNotice(row: NoticeRow, contract: NoticeContract, today: string): Notice {
  // A company that has since left the contract keeps its place, without a name.
  const company = (participantId: string): NoticeCompany => {
    const party = contract.parties.find((other) => other.participantId === participantId);
    return party === undefined ? { participantId, name: '', nameAr: null } : noticeCompany(party);
  };
  return {
    id: row.id,
    contractId: row.contractId,
    contractReference: contract.reference,
    number: row.number,
    kind: row.kind as Notice['kind'],
    subject: row.subject,
    clause: row.clause,
    servedOn: row.servedOn,
    servedBy: company(row.servedByParticipantId),
    servedTo: row.servedToParticipantIds.map(company),
    replyDueOn: row.replyDueOn,
    status: row.status as Notice['status'],
    closedOn: row.closedOn,
    overdue: row.status === 'open' && row.replyDueOn !== null && row.replyDueOn < today,
    rowVersion: row.rowVersion,
  };
}
