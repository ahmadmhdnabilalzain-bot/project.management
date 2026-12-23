import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { projectPeople } from '../roster/roster.schema.js';
import type {
  AttendanceEvent,
  CosignRequest,
  RecordEntryRequest,
} from './attendance-event.contract.js';
import {
  ATTENDANCE_ERROR_REASONS,
  AttendanceError,
  refusedAsAttendanceError,
} from './attendance-event.errors.js';
import { attendanceEventId } from './attendance-event.id.js';
import { toEvent } from './attendance-event.list.js';
import { findEventRow } from './attendance-event.repository.js';
import { attendanceEventDecisions, attendanceEvents } from './attendance-event.schema.js';

export interface EntryCaller {
  readonly tenantId: string;
  readonly userId: string;
  /** The organisation the caller acts for: the holder of the worker. */
  readonly orgId: string;
}

/** The scope every statement of an entry and its co-signing runs in. */
export const entryScope = (caller: EntryCaller, projectId: string): RequestScope => ({
  tenantId: caller.tenantId,
  projectId,
  partyOrgId: caller.orgId,
});

const RECORD_TYPE = 'attendance_event';

/**
 * Attendance typed by hand and its co-signing. Both run inside the caller's idempotent transaction,
 * in `entryScope`. Row security and two triggers hold the rules; no name reaches a log or an audit
 * event.
 */
export class AttendanceEntryService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly grants: Pick<RecordGrantService, 'grant'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
  ) {}

  async recordIn(
    tx: TenantTransaction,
    caller: EntryCaller,
    projectId: string,
    input: RecordEntryRequest,
  ): Promise<AttendanceEvent> {
    const occurredAt = new Date(input.occurredAt);
    const employerOrgId = await this.requireEmployer(tx, caller, projectId, input, occurredAt);
    const id = attendanceEventId(occurredAt);
    // No RETURNING: the row is hidden from its own writer until the originator grant exists.
    await refusedAsAttendanceError(() =>
      tx.insert(attendanceEvents).values({
        id,
        tenantId: caller.tenantId,
        projectId,
        workerRef: input.workerId,
        workerId: input.workerId,
        holderOrgId: caller.orgId,
        employerOrgId,
        direction: input.direction,
        verificationMethod: 'manual',
        deviceTime: occurredAt,
        // Both are set by the database.
        receivedAt: occurredAt,
        skewSeconds: 0,
        verification: 'unverified',
        unverifiedReason: 'MANUAL_PENDING_COSIGN',
        entryReason: input.reason,
        enteredBy: caller.userId,
        correctsEventId: input.correctsEventId ?? null,
        attachmentId: input.attachmentId ?? null,
      }),
    );
    await this.grants.grant(
      tx,
      { userId: caller.userId },
      { recordType: RECORD_TYPE, recordId: id, orgId: caller.orgId, grantRole: 'originator' },
    );
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'attendance.entry_typed',
      recordType: RECORD_TYPE,
      recordId: id,
      after: { ...input, holderOrgId: caller.orgId },
    });
    return this.requireEvent(tx, projectId, id);
  }

  async cosignIn(
    tx: TenantTransaction,
    caller: EntryCaller,
    projectId: string,
    eventId: string,
    input: CosignRequest,
  ): Promise<AttendanceEvent> {
    const reason = input.decision === 'rejected' ? input.reason : null;
    await refusedAsAttendanceError(() =>
      tx.insert(attendanceEventDecisions).values({
        id: randomUUID(),
        tenantId: caller.tenantId,
        projectId,
        eventId,
        decision: input.decision,
        refusalReason: reason,
        decidedBy: caller.userId,
      }),
    );
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'attendance.review_decided',
      recordType: RECORD_TYPE,
      recordId: eventId,
      after: { decision: input.decision, reason },
    });
    return this.requireEvent(tx, projectId, eventId);
  }

  /**
   * A stored answer with the person put back: the idempotency store holds none. A replay shows the
   * stored facts, and the name only while the caller's company still holds the worker.
   */
  async withPerson(
    caller: EntryCaller,
    projectId: string,
    stored: AttendanceEvent,
  ): Promise<AttendanceEvent> {
    const current = await this.database.withScope(entryScope(caller, projectId), (tx) =>
      findEventRow(tx, projectId, stored.id),
    );
    return { ...stored, person: current === undefined ? null : toEvent(current).person };
  }

  /** The employer on the assignment that covers the day; the trigger checks it again. */
  private async requireEmployer(
    tx: TenantTransaction,
    caller: EntryCaller,
    projectId: string,
    { workerId }: RecordEntryRequest,
    occurredAt: Date,
  ): Promise<string> {
    const day = sql`(${occurredAt.toISOString()}::timestamptz at time zone 'Asia/Dubai')::date`;
    const [assignment] = await tx
      .select({ employerOrgId: projectPeople.employerOrgId })
      .from(projectPeople)
      .where(
        and(
          eq(projectPeople.projectId, projectId),
          eq(projectPeople.ownerOrgId, caller.orgId),
          eq(projectPeople.workerId, workerId),
          sql`${projectPeople.status} <> 'planned' and ${projectPeople.fromDate} <= ${day}
            and (${projectPeople.toDate} is null or ${projectPeople.toDate} >= ${day})`,
        ),
      )
      .orderBy(desc(projectPeople.fromDate))
      .limit(1);
    if (assignment === undefined) {
      throw new AttendanceError(ATTENDANCE_ERROR_REASONS.workerUnknown);
    }
    return assignment.employerOrgId;
  }

  private async requireEvent(
    tx: TenantTransaction,
    projectId: string,
    eventId: string,
  ): Promise<AttendanceEvent> {
    const row = await findEventRow(tx, projectId, eventId);
    if (row === undefined) throw new AttendanceError(ATTENDANCE_ERROR_REASONS.notFound);
    return toEvent(row);
  }
}
