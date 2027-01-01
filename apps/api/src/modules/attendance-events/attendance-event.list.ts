import type { Database } from '../../platform/database/database.js';
import type { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import type {
  AttendanceEvent,
  ListEventsQuery,
  ReviewEntry,
  ReviewQueueQuery,
} from '@pm/contracts';
import { EVENT_CURSOR, QUEUE_CURSOR } from './attendance-event.cursor.js';
import { type EventRow, listEventRows, waitingEntryRows } from './attendance-event.repository.js';

export interface EventReader {
  readonly tenantId: string;
  readonly orgId: string;
  /** A cursor is of the person it was given to, not of the whole company. */
  readonly userId: string;
}

export interface EventPage<Item = AttendanceEvent> {
  readonly items: Item[];
  readonly nextCursor: string | null;
}

type Signer = Pick<CursorSigner, 'encode' | 'decode'>;

export function toEvent(row: EventRow): AttendanceEvent {
  const verification = row.verification as AttendanceEvent['verification'];
  return {
    id: row.id,
    source: row.deviceId === null ? 'hand' : 'device',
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
    verification,
    unverifiedReason: row.unverifiedReason as AttendanceEvent['unverifiedReason'],
    entryReason: row.entryReason as AttendanceEvent['entryReason'],
    correctsEventId: row.correctsEventId,
    decision:
      row.decision === null || row.decidedAt === null
        ? null
        : {
            decision: row.decision as 'confirmed' | 'rejected',
            reason: row.refusalReason as NonNullable<AttendanceEvent['decision']>['reason'],
            decidedAt: row.decidedAt.toISOString(),
          },
    effectiveState:
      row.decision === 'confirmed'
        ? 'verified'
        : row.decision === 'rejected'
          ? 'rejected'
          : verification,
  };
}

/** `rows` holds one row more than the page when another page exists. */
function pageOf<Item>(
  rows: EventRow[],
  limit: number,
  toItem: (row: EventRow) => Item,
  cursorAfter: (last: EventRow) => string,
): EventPage<Item> {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  return {
    items: shown.map(toItem),
    nextCursor: rows.length > limit && last !== undefined ? cursorAfter(last) : null,
  };
}

/** One page of the events of the reader's own organisation on a project. */
export async function listAttendanceEvents(
  database: Pick<Database, 'withScope'>,
  cursors: Signer,
  reader: EventReader,
  projectId: string,
  { cursor, limit, day }: ListEventsQuery,
): Promise<EventPage> {
  const scope = {
    tenantId: reader.tenantId,
    filters: { projectId, orgId: reader.orgId, userId: reader.userId, day },
  };
  const after = cursor === undefined ? undefined : cursors.decode(EVENT_CURSOR, scope, cursor).id;
  const rows = await database.withScope(
    { tenantId: reader.tenantId, projectId, partyOrgId: reader.orgId },
    (tx) =>
      listEventRows(tx, projectId, {
        tenantId: reader.tenantId,
        orgId: reader.orgId,
        limit: limit + 1,
        ...(day === undefined ? {} : { day }),
        ...(after === undefined ? {} : { after }),
      }),
  );
  return pageOf(rows, limit, toEvent, (last) =>
    cursors.encode(EVENT_CURSOR, scope, { id: last.id }),
  );
}

/** One page of the reader's hand entries that wait for a decision, oldest first. */
export async function listWaitingEntries(
  database: Pick<Database, 'withScope'>,
  cursors: Signer,
  reader: EventReader,
  projectId: string,
  { cursor, limit }: ReviewQueueQuery,
): Promise<EventPage<ReviewEntry>> {
  const scope = {
    tenantId: reader.tenantId,
    filters: { projectId, orgId: reader.orgId, userId: reader.userId },
  };
  const after = cursor === undefined ? undefined : cursors.decode(QUEUE_CURSOR, scope, cursor);
  const rows = await database.withScope(
    { tenantId: reader.tenantId, projectId, partyOrgId: reader.orgId },
    (tx) =>
      waitingEntryRows(tx, projectId, reader.orgId, {
        limit: limit + 1,
        ...(after === undefined ? {} : { after }),
      }),
  );
  const toEntry = (row: EventRow): ReviewEntry => ({
    ...toEvent(row),
    typedByYou: row.enteredBy === reader.userId,
  });
  return pageOf(rows, limit, toEntry, (last) =>
    cursors.encode(QUEUE_CURSOR, scope, {
      receivedAt: last.receivedAt.toISOString(),
      id: last.id,
    }),
  );
}
