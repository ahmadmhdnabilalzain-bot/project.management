/** Writes one notice of a visit and its event, in the caller's transaction. */
import { authorityVisitNoticeDueV1 } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { authorityVisitNotices, type VISIT_NOTICES } from './inspections.schema.js';

export interface VisitNotice {
  readonly tenantId: string;
  readonly projectId: string;
  readonly inspectionId: string;
  readonly notice: (typeof VISIT_NOTICES)[number];
  readonly windowStart: string | null;
  readonly windowEnd: string | null;
}

export type NoticeActor = Parameters<Outbox['emit']>[2]['actor'];

/** `false` when a notice of the period was written before. */
export async function sendVisitNotice(
  tx: TenantTransaction,
  outbox: Pick<Outbox, 'emit'>,
  actor: NoticeActor,
  notice: VisitNotice,
): Promise<boolean> {
  const [written] = await tx
    .insert(authorityVisitNotices)
    .values(notice)
    .onConflictDoNothing()
    .returning({ id: authorityVisitNotices.id });
  if (written === undefined) return false;
  await outbox.emit(tx, authorityVisitNoticeDueV1, {
    aggregateId: written.id,
    aggregateVersion: 1,
    projectId: notice.projectId,
    actor,
    payload: { inspection_id: notice.inspectionId, notice: notice.notice },
  });
  return true;
}
