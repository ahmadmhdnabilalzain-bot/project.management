import { blockerRaisedV1 } from '@pm/contracts';
import { ParticipationRepository } from '../auth-session/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../platform/events/consumers/handler.js';
import { BlockerRepository } from './blocker.repository.js';
import { seatOf } from './blocker.seats.js';
import { may } from './blocker.visibility.js';

/**
 * Who a raised blocker waits for: the people of the blocking organisation whose role may clear it,
 * at its place and in its discipline. A record-only party has no people, so the organisation that
 * acts for it is told. Runs in the delivery's transaction, bound to the event's project.
 */
export async function blockingPeople({
  tx,
  event,
}: {
  readonly tx: TenantTransaction;
  readonly event: ConsumedEvent;
}): Promise<readonly { userId: string; organisationId: string }[]> {
  const raised = blockerRaisedV1.payload.parse(event.payload);
  const { tenantId, projectId } = event.envelope;
  if (projectId === null) throw new Error('A blocker event names no project.');
  const repository = new BlockerRepository();
  const participations = new ParticipationRepository();
  const organisationId = raised.proxy_org_id ?? raised.blocking_org_id;
  const blocker = await repository.findStored(tx, projectId, raised.blocker_id);
  const locationPath =
    blocker.locationId === null
      ? null
      : await repository.locationPath(tx, projectId, blocker.locationId);
  const told: { userId: string; organisationId: string }[] = [];
  // In turn: the delivery holds one connection.
  for (const userId of await repository.seatedUsers(tx, projectId, organisationId)) {
    const seat = await seatOf(participations, tx, { tenantId, userId, projectId });
    if (seat === null || seat.principal.suspended === true) continue;
    if (seat.principal.orgId !== organisationId) continue;
    const viewer = { principal: seat.principal, projectId };
    if (may(viewer, 'blocker:edit', { locationPath, discipline: blocker.discipline })) {
      told.push({ userId, organisationId });
    }
  }
  return told;
}
