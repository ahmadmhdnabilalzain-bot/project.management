import type { Notice } from '@pm/contracts';
import type { contractNotice } from './persistence/schema.js';

export type NoticeRow = typeof contractNotice.$inferSelect;

export const presentNotice = (
  row: NoticeRow,
  contractReference: string,
  today: string,
): Notice => ({
  id: row.id,
  contractId: row.contractId,
  contractReference,
  number: row.number,
  kind: row.kind as Notice['kind'],
  subject: row.subject,
  clause: row.clause,
  servedOn: row.servedOn,
  servedByParticipantId: row.servedByParticipantId,
  servedToParticipantIds: row.servedToParticipantIds,
  replyDueOn: row.replyDueOn,
  status: row.status as Notice['status'],
  closedOn: row.closedOn,
  overdue: row.status === 'open' && row.replyDueOn !== null && row.replyDueOn < today,
  rowVersion: row.rowVersion,
});
