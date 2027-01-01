import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { attendanceDevices, workers } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { recordPartyGrant } from '../../platform/grants/record-party-grant.schema.js';
import { lowestIdAt } from './attendance-event.repository.js';
import { attendanceEventDecisions, attendanceEvents } from './attendance-event.schema.js';
import type { Assurance } from './vocabulary.js';

/** One swipe as it counts now: decided, and without the events a confirmed correction replaced. */
export interface EffectiveSwipe {
  readonly eventId: string;
  readonly personKey: string;
  readonly direction: 'in' | 'out';
  readonly time: Date;
  readonly state: 'verified' | 'unverified';
  readonly assurance: Assurance | null;
  readonly unverifiedReason: string | null;
  readonly workerReference: string;
  readonly workerId: string | null;
  /** Null unless the caller holds the worker: row security keeps the name. */
  readonly fullName: string | null;
  readonly holderOrgId: string | null;
  readonly employerOrgId: string | null;
  readonly deviceId: string | null;
  readonly deviceName: string | null;
}

export interface SwipeQuery {
  readonly tenantId: string;
  readonly projectId: string;
  readonly orgId: string;
  readonly from: Date;
  /** Exclusive. */
  readonly to?: Date;
  readonly limit: number;
}

export interface Swipes {
  readonly swipes: EffectiveSwipe[];
  /** False: the span holds more swipes than `limit`, and the oldest were not read. */
  readonly complete: boolean;
}

/**
 * The swipes the organisation is granted in a span of device time, newest first. It starts from the
 * organisation's own grants, whose ids sort by device time, so its cost does not depend on what
 * others hold. A refused swipe is left out, and so is one whose correction was confirmed.
 */
export async function readEffectiveSwipes(
  tx: TenantTransaction,
  { tenantId, projectId, orgId, from, to, limit }: SwipeQuery,
): Promise<Swipes> {
  // Read on their own first: whether the span was cut is decided before anything is filtered out.
  const granted = await tx
    .select({ id: recordPartyGrant.recordId })
    .from(recordPartyGrant)
    .where(
      and(
        eq(recordPartyGrant.tenantId, tenantId),
        eq(recordPartyGrant.projectId, projectId),
        eq(recordPartyGrant.orgId, orgId),
        // A literal, so that the partial index applies.
        sql`${recordPartyGrant.recordType} = 'attendance_event'`,
        gte(recordPartyGrant.recordId, lowestIdAt(from.getTime())),
        to === undefined ? undefined : lt(recordPartyGrant.recordId, lowestIdAt(to.getTime())),
      ),
    )
    .orderBy(desc(recordPartyGrant.recordId))
    .limit(limit + 1);
  const complete = granted.length <= limit;
  const ids = granted.slice(0, limit).map(({ id }) => id);
  const rows = await tx
    .select({
      eventId: attendanceEvents.id,
      workerReference: attendanceEvents.workerRef,
      workerId: attendanceEvents.workerId,
      fullName: workers.fullName,
      holderOrgId: attendanceEvents.holderOrgId,
      employerOrgId: attendanceEvents.employerOrgId,
      deviceId: attendanceEvents.deviceId,
      deviceName: attendanceDevices.name,
      direction: attendanceEvents.direction,
      time: attendanceEvents.deviceTime,
      assurance: attendanceEvents.assurance,
      unverifiedReason: attendanceEvents.unverifiedReason,
      verification: attendanceEvents.verification,
      decision: attendanceEventDecisions.decision,
    })
    .from(attendanceEvents)
    .leftJoin(
      workers,
      and(
        eq(workers.tenantId, attendanceEvents.tenantId),
        eq(workers.id, attendanceEvents.workerId),
      ),
    )
    .leftJoin(
      attendanceDevices,
      and(
        eq(attendanceDevices.tenantId, attendanceEvents.tenantId),
        eq(attendanceDevices.id, attendanceEvents.deviceId),
      ),
    )
    .leftJoin(
      attendanceEventDecisions,
      and(
        eq(attendanceEventDecisions.tenantId, attendanceEvents.tenantId),
        eq(attendanceEventDecisions.eventId, attendanceEvents.id),
      ),
    )
    .where(
      and(
        eq(attendanceEvents.projectId, projectId),
        // One array parameter: the planner cannot start from the events, and any number of ids fits.
        sql`${attendanceEvents.id} = any(${sql.param(ids)}::uuid[])`,
        sql`not exists (
          select 1 from attendance_event c
          join attendance_event_decision d on d.tenant_id = c.tenant_id and d.event_id = c.id
          where c.tenant_id = ${attendanceEvents.tenantId}
            and c.corrects_event_id = ${attendanceEvents.id} and d.decision = 'confirmed')`,
      ),
    )
    .orderBy(desc(attendanceEvents.id));
  const swipes = rows.flatMap<EffectiveSwipe>(({ verification, decision, ...row }) =>
    decision === 'rejected'
      ? []
      : [
          {
            ...row,
            direction: row.direction as EffectiveSwipe['direction'],
            assurance: row.assurance as Assurance | null,
            personKey: row.workerId ?? `${row.deviceId ?? ''}:${row.workerReference}`,
            state:
              decision === 'confirmed' || verification === 'verified' ? 'verified' : 'unverified',
          },
        ],
  );
  return { swipes, complete };
}
