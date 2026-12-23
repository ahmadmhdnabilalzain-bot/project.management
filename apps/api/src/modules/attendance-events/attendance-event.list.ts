import type { Database } from '../../platform/database/database.js';
import type { AttendanceEvent, ListEventsQuery } from './attendance-event.contract.js';
import { decodeEventCursor, encodeEventCursor } from './attendance-event.cursor.js';
import { type EventRow, listEventRows } from './attendance-event.repository.js';

export interface EventReader {
  readonly tenantId: string;
  readonly orgId: string;
}

export interface EventPage {
  readonly items: AttendanceEvent[];
  readonly nextCursor: string | null;
}

function toEvent(row: EventRow): AttendanceEvent {
  return {
    id: row.id,
    deviceId: row.deviceId,
    workerReference: row.workerRef,
    person:
      row.workerId === null || row.fullName === null
        ? null
        : { workerId: row.workerId, fullName: row.fullName },
    employerOrganisationId: row.employerOrgId,
    direction: row.direction as AttendanceEvent['direction'],
    verificationMethod: row.verificationMethod as AttendanceEvent['verificationMethod'],
    deviceTime: row.deviceTime.toISOString(),
    receivedAt: row.receivedAt.toISOString(),
    verification: row.verification as AttendanceEvent['verification'],
    unverifiedReason: row.unverifiedReason as AttendanceEvent['unverifiedReason'],
  };
}

/** One page of the events of the reader's own organisation on a project. */
export async function listAttendanceEvents(
  database: Pick<Database, 'withScope'>,
  reader: EventReader,
  projectId: string,
  { cursor, limit, day }: ListEventsQuery,
): Promise<EventPage> {
  const after = cursor === undefined ? undefined : decodeEventCursor(cursor);
  const rows = await database.withScope(
    { tenantId: reader.tenantId, projectId, partyOrgId: reader.orgId },
    // One extra row tells whether another page exists.
    (tx) =>
      listEventRows(tx, projectId, {
        tenantId: reader.tenantId,
        orgId: reader.orgId,
        limit: limit + 1,
        ...(day === undefined ? {} : { day }),
        ...(after === undefined ? {} : { after }),
      }),
  );
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  return {
    items: shown.map(toEvent),
    nextCursor: rows.length > limit && last !== undefined ? encodeEventCursor(last.id) : null,
  };
}
