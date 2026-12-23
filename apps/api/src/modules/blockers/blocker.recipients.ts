import { blockerRaisedV1 } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../platform/events/consumers/handler.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { BlockerRepository } from './blocker.repository.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { may } from './blocker.visibility.js';

/**
 * Who a raised blocker waits for: the people of the blocking organisation whose role may clear it,
 * at its place and in its discipline, and never the person who raised it. A record-only party has
 * no people, so the organisation that acts for it is told. A delivery that arrives after the
 * blocker left `open` tells nobody. Runs in the delivery's transaction, bound to the event's
 * project.
 */
export function blockingPeople(logger: Pick<EventLogger, 'warn'>) {
  const repository = new BlockerRepository();
  const seatOf = seatReader(logger);

  return async ({
    tx,
    event,
  }: {
    readonly tx: TenantTransaction;
    readonly event: ConsumedEvent;
  }): Promise<readonly { userId: string; organisationId: string }[]> => {
    const raised = blockerRaisedV1.payload.parse(event.payload);
    const { tenantId, projectId } = event.envelope;
    if (projectId === null) throw new Error('A blocker event names no project.');
    const organisationId = raised.proxy_org_id ?? raised.blocking_org_id;
    const blocker = await repository.findStored(tx, projectId, raised.blocker_id);
    if (blocker.status !== 'open') return [];
    const raiser = await repository.raisedBy(tx, projectId, blocker.id);
    const locationPath =
      blocker.locationId === null
        ? null
        : await repository.placePath(tx, projectId, blocker.locationId);
    const told: { userId: string; organisationId: string }[] = [];
    // In turn: the delivery holds one connection.
    for (const userId of await repository.seatedUsers(tx, projectId, organisationId)) {
      if (userId === raiser) continue;
      const seat = await seatOf(tx, { tenantId, userId, projectId });
      // A suspended company is refused `blocker:edit` below, by the policy.
      if (seat === null) continue;
      if (seat.principal.orgId !== organisationId) continue;
      const viewer = { principal: seat.principal, projectId };
      if (may(viewer, 'blocker:edit', { locationPath, discipline: blocker.discipline })) {
        told.push({ userId, organisationId });
      }
    }
    return told;
  };
}
