import { blockerLateV1, blockerRaisedV1, blockerStatusChangedV1 } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { Blocker, BlockerViewer } from './blocker.model.js';

/** What both events say about a blocker. */
function common(blocker: Blocker) {
  return {
    blocker_id: blocker.id,
    blocked_org_id: blocker.blockedOrgId,
    blocking_org_id: blocker.blockingOrgId,
    proxy_org_id: blocker.proxyOrgId,
    location_id: blocker.locationId,
    wbs_node_id: blocker.wbsNodeId,
    cause_class: blocker.causeClass,
    neutral_cause: null,
    needed_by: blocker.neededBy,
  };
}

/** Who an event says acted: only the person's id and the project. */
export interface EventViewer {
  readonly principal: Pick<BlockerViewer['principal'], 'userId'>;
  readonly projectId: string;
}

const about = ({ principal, projectId }: EventViewer, blocker: Blocker) => ({
  aggregateId: blocker.id,
  aggregateVersion: blocker.rowVersion,
  projectId,
  actor: { type: 'user', id: principal.userId } as const,
});

export async function emitRaised(
  outbox: Outbox,
  tx: TenantTransaction,
  viewer: BlockerViewer,
  blocker: Blocker,
): Promise<void> {
  await outbox.emit(tx, blockerRaisedV1, {
    ...about(viewer, blocker),
    payload: {
      ...common(blocker),
      reason_category: blocker.reasonCategory,
      impact_level: blocker.impactLevel,
      has_cost: blocker.hasCost,
      cause_authority_kind: blocker.causeAuthorityKind,
      source_kind: blocker.sourceKind,
    },
  });
}

export async function emitStatusChanged(
  outbox: Outbox,
  tx: TenantTransaction,
  viewer: EventViewer,
  blocker: Blocker,
  change?: 'redated' | 'cancelled' | 'reassigned',
): Promise<void> {
  await outbox.emit(tx, blockerStatusChangedV1, {
    ...about(viewer, blocker),
    payload: {
      ...standing(blocker),
      ...(change === undefined ? {} : { change }),
    },
  });
}

/** What `blocker.status_changed.v1` and `blocker.late.v1` both carry. */
function standing(blocker: Blocker) {
  return {
    ...common(blocker),
    status: blocker.status,
    expected_clear_date: blocker.expectedClearDate,
    escalation_level: blocker.escalationLevel,
  };
}

/** No person did this: the date passed. */
export async function emitLate(
  outbox: Outbox,
  tx: TenantTransaction,
  blocker: Blocker,
  noticeId: string,
): Promise<void> {
  await outbox.emit(tx, blockerLateV1, {
    aggregateId: noticeId,
    aggregateVersion: 1,
    projectId: blocker.projectId,
    actor: { type: 'system', id: null },
    payload: standing(blocker),
  });
}
