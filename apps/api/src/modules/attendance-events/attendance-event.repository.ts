import { and, desc, eq, lt, lte, or, sql } from 'drizzle-orm';
import { workers } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { EventPosition } from './attendance-event.cursor.js';
import { attendanceEvents } from './attendance-event.schema.js';

export interface EventFilter {
  readonly limit: number;
  readonly day?: string;
  readonly after?: EventPosition;
}

/**
 * Events row security grants the bound organisation. The worker is a left join on purpose: the
 * roster is private to its holder, so anyone else gets the event with no person.
 */
export function listEventRows(
  tx: TenantTransaction,
  projectId: string,
  { limit, day, after }: EventFilter,
) {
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
    })
    .from(attendanceEvents)
    .leftJoin(
      workers,
      and(
        eq(workers.tenantId, attendanceEvents.tenantId),
        eq(workers.id, attendanceEvents.workerId),
      ),
    )
    .where(
      and(
        eq(attendanceEvents.projectId, projectId),
        day === undefined
          ? undefined
          : // A range on the column, so the time index serves it.
            sql`${attendanceEvents.deviceTime} >= (${day}::date::timestamp at time zone 'Asia/Dubai')
              and ${attendanceEvents.deviceTime} < ((${day}::date + 1)::timestamp at time zone 'Asia/Dubai')`,
        // The keyset. The first condition is the one the time index starts from; the second drops
        // the rows of that same instant that were already shown.
        after === undefined ? undefined : lte(attendanceEvents.deviceTime, after.deviceTime),
        after === undefined
          ? undefined
          : or(
              lt(attendanceEvents.deviceTime, after.deviceTime),
              lt(attendanceEvents.id, after.id),
            ),
      ),
    )
    .orderBy(desc(attendanceEvents.deviceTime), desc(attendanceEvents.id))
    .limit(limit);
}

export type EventRow = Awaited<ReturnType<typeof listEventRows>>[number];
