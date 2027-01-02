import { blockerLateV1, blockerRaisedV1, blockerStatusChangedV1 } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../platform/events/consumers/handler.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { Blocker, BlockerStatus } from './blocker.model.js';
import { BlockerRepository } from './blocker.repository.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { may } from './blocker.visibility.js';

/** The people of which companies, and what their role must hold to be told. */
interface Audience {
  readonly organisationIds: readonly string[];
  readonly permission: Permission;
}

interface Delivery {
  readonly tx: TenantTransaction;
  readonly event: ConsumedEvent;
}

type Told = readonly { userId: string; organisationId: string }[];

const repository = new BlockerRepository();

/**
 * The seated people of the audience whose own role holds its permission at the blocker's place and
 * discipline, never `actorId`. Runs in the delivery's transaction, bound to the event's project.
 */
function peopleOf(logger: Pick<EventLogger, 'warn'>) {
  const seatOf = seatReader(logger);

  return async (
    { tx, event }: Delivery,
    blocker: Blocker,
    { organisationIds, permission }: Audience,
    actorId: string | null,
  ): Promise<Told> => {
    const { tenantId } = event.envelope;
    const { projectId } = blocker;
    const locationPath =
      blocker.locationId === null
        ? null
        : await repository.placePath(tx, projectId, blocker.locationId);
    const told: { userId: string; organisationId: string }[] = [];
    // In turn: the delivery holds one connection.
    for (const organisationId of new Set(organisationIds)) {
      for (const userId of await repository.seatedUsers(tx, projectId, organisationId)) {
        if (userId === actorId) continue;
        const seat = await seatOf(tx, { tenantId, userId, projectId });
        // A suspended company is refused by the policy.
        if (seat?.principal.orgId !== organisationId) continue;
        const viewer = { principal: seat.principal, projectId };
        if (may(viewer, permission, { locationPath, discipline: blocker.discipline })) {
          told.push({ userId, organisationId });
        }
      }
    }
    return told;
  };
}

async function blockerOf({ tx, event }: Delivery, blockerId: string): Promise<Blocker> {
  const { projectId } = event.envelope;
  if (projectId === null) throw new Error('A blocker event names no project.');
  return repository.findStored(tx, projectId, blockerId);
}

/** A record-only party has no people, so the organisation that acts for it is told. */
const blockingAudience = (blocker: Blocker): Audience => ({
  organisationIds: [blocker.proxyOrgId ?? blocker.blockingOrgId],
  permission: 'blocker:acknowledge',
});

const waitingAudience = (blocker: Blocker): Audience => ({
  organisationIds: [blocker.blockedOrgId, blocker.ownerOrgId],
  permission: 'blocker:close',
});

export type Side = 'blocking' | 'blocked';

const audienceOf = (side: Side, blocker: Blocker): Audience =>
  side === 'blocking' ? blockingAudience(blocker) : waitingAudience(blocker);

/**
 * Who a raised blocker waits for: the people of the blocking side who may clear it, and never the
 * person who raised it. A delivery that arrives after the blocker left `open` tells nobody.
 */
export function blockingPeople(logger: Pick<EventLogger, 'warn'>) {
  const told = peopleOf(logger);

  return async (delivery: Delivery): Promise<Told> => {
    const raised = blockerRaisedV1.payload.parse(delivery.event.payload);
    const blocker = await blockerOf(delivery, raised.blocker_id);
    // A blocker handed on since is told to its new holder by the reassignment.
    if (blocker.status !== 'open' || blocker.blockingOrgId !== raised.blocking_org_id) return [];
    const raiser = await repository.raisedBy(delivery.tx, blocker.projectId, blocker.id);
    return told(delivery, blocker, blockingAudience(blocker), raiser);
  };
}

export interface ChangeAudience {
  readonly change: 'redated' | 'cancelled' | 'reassigned';
  readonly side: Side;
}

/**
 * Who hears of a change: the blocking side as it is now, or the blocked company and the raiser.
 * Never the person who made it, and nobody once the blocker has moved past what the event says.
 */
export function changePeople(logger: Pick<EventLogger, 'warn'>, { change, side }: ChangeAudience) {
  const told = peopleOf(logger);
  const status: BlockerStatus = change === 'cancelled' ? 'cancelled' : 'open';

  return async (delivery: Delivery): Promise<Told> => {
    const payload = blockerStatusChangedV1.payload.parse(delivery.event.payload);
    if (payload.change !== change) return [];
    const blocker = await blockerOf(delivery, payload.blocker_id);
    if (blocker.status !== status || blocker.blockingOrgId !== payload.blocking_org_id) return [];
    const audience = audienceOf(side, blocker);
    return told(delivery, blocker, audience, delivery.event.envelope.actor.id);
  };
}

/** Who hears that a blocker is past its date: nobody once it has left `open`. */
export function latePeople(logger: Pick<EventLogger, 'warn'>, side: Side) {
  const told = peopleOf(logger);

  return async (delivery: Delivery): Promise<Told> => {
    const { blocker_id: blockerId } = blockerLateV1.payload.parse(delivery.event.payload);
    const blocker = await blockerOf(delivery, blockerId);
    if (blocker.status !== 'open') return [];
    return told(delivery, blocker, audienceOf(side, blocker), null);
  };
}
