import { and, asc, desc, eq, gte, isNull, lt, type SQL, sql } from 'drizzle-orm';
import { workers } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { recordPartyGrant } from '../../platform/grants/record-party-grant.schema.js';
import { attendanceEventDecisions, attendanceEvents } from './attendance-event.schema.js';

export interface EventFilter {
  readonly tenantId: string;
  readonly orgId: string;
  readonly limit: number;
  readonly day?: string;
  /** The id of the last event shown. */
  readonly after?: string;
}

const DAY_MILLISECONDS = 86_400_000;

/** The lowest id an event of that instant can have: ids start with the device time. */
export const lowestIdAt = (milliseconds: number): string => {
  const hex = milliseconds.toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8)}-0000-0000-000000000000`;
};

/** A day on the UAE calendar (UTC+4, no summer time) as a range of event ids. */
function idsOfDay(day: string) {
  const start = Date.parse(`${day}T00:00:00+04:00`);
  return and(
    gte(recordPartyGrant.recordId, lowestIdAt(start)),
    lt(recordPartyGrant.recordId, lowestIdAt(start + DAY_MILLISECONDS)),
  );
}

/**
 * Events granted to the organisation, newest first. It starts from the organisation's own grants,
 * whose ids sort by device time, and stops at the page: its cost does not depend on what others
 * hold, nor on how many events the organisation has. Row security alone would give the same rows,
 * but by reading every event of the project and asking about each.
 */
export function listEventRows(
  tx: TenantTransaction,
  projectId: string,
  { tenantId, orgId, limit, day, after }: EventFilter,
) {
  const own = tx
    .select({ id: recordPartyGrant.recordId })
    .from(recordPartyGrant)
    .where(
      and(
        eq(recordPartyGrant.tenantId, tenantId),
        eq(recordPartyGrant.projectId, projectId),
        eq(recordPartyGrant.orgId, orgId),
        // A literal, so that the partial index applies.
        sql`${recordPartyGrant.recordType} = 'attendance_event'`,
        day === undefined ? undefined : idsOfDay(day),
        after === undefined ? undefined : lt(recordPartyGrant.recordId, after),
      ),
    )
    .orderBy(desc(recordPartyGrant.recordId))
    .limit(limit);
  return (
    eventRows(tx)
      // An array made once, not a join: the planner cannot then start from the events.
      .where(
        and(
          eq(attendanceEvents.projectId, projectId),
          sql`${attendanceEvents.id} = any(array(${own}))`,
        ),
      )
      .orderBy(desc(attendanceEvents.id))
  );
}

/**
 * Events with their person and decision. The worker is a left join on purpose: the roster is
 * private to its holder, so anyone else gets the event with no person.
 */
function eventRows(tx: TenantTransaction) {
  return tx
    .select({
      id: attendanceEvents.id,
      deviceId: attendanceEvents.deviceId,
      workerRef: attendanceEvents.workerRef,
      workerId: workers.id,
      fullName: workers.fullName,
      employerOrgId: attendanceEvents.employerOrgId,
      direction: attendanceEvents.direction,
      verificationMethod: attendanceEvents.verificationMethod,
      deviceTime: attendanceEvents.deviceTime,
      receivedAt: attendanceEvents.receivedAt,
      verification: attendanceEvents.verification,
      unverifiedReason: attendanceEvents.unverifiedReason,
      entryReason: attendanceEvents.entryReason,
      enteredBy: attendanceEvents.enteredBy,
      correctsEventId: attendanceEvents.correctsEventId,
      decision: attendanceEventDecisions.decision,
      refusalReason: attendanceEventDecisions.refusalReason,
      decidedAt: attendanceEventDecisions.decidedAt,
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
      attendanceEventDecisions,
      and(
        eq(attendanceEventDecisions.tenantId, attendanceEvents.tenantId),
        eq(attendanceEventDecisions.eventId, attendanceEvents.id),
      ),
    )
    .$dynamic();
}

export type EventRow = Awaited<ReturnType<typeof eventRows>>[number];

export async function findEventRow(
  tx: TenantTransaction,
  projectId: string,
  eventId: string,
): Promise<EventRow | undefined> {
  const [row] = await eventRows(tx).where(
    and(eq(attendanceEvents.projectId, projectId), eq(attendanceEvents.id, eventId)),
  );
  return row;
}

/**
 * The organisation's hand entries without a decision, oldest first. It reads only rows the
 * organisation holds (`attendance_event_hand_queue_idx`), so its cost tells nothing of others'.
 */
export function waitingEntryRows(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
  { limit, after }: { limit: number; after?: { receivedAt: string; id: string } },
) {
  const later: SQL | undefined =
    after === undefined
      ? undefined
      : sql`(${attendanceEvents.receivedAt}, ${attendanceEvents.id}) > (${after.receivedAt}::timestamptz, ${after.id}::uuid)`;
  return eventRows(tx)
    .where(
      and(
        eq(attendanceEvents.projectId, projectId),
        eq(attendanceEvents.holderOrgId, orgId),
        isNull(attendanceEvents.deviceId),
        isNull(attendanceEventDecisions.id),
        later,
      ),
    )
    .orderBy(asc(attendanceEvents.receivedAt), asc(attendanceEvents.id))
    .limit(limit);
}
