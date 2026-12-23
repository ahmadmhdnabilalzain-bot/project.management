import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { attachments } from '../../platform/database/schema/index.js';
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
import { toEvent } from './attendance-event.list.js';
import { findEventRow } from './attendance-event.repository.js';
import { attendanceEventDecisions } from './attendance-event.schema.js';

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
 * in `entryScope`. The database function and the decision's trigger hold the rules; no name reaches a log or an audit
 * event.
 */
export class AttendanceEntryService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
  ) {}

  async recordIn(
    tx: TenantTransaction,
    caller: EntryCaller,
    projectId: string,
    input: RecordEntryRequest,
  ): Promise<AttendanceEvent> {
    await this.requireOwnUpload(tx, caller, projectId, input.attachmentId);
    const id = await refusedAsAttendanceError(async () => {
      // The database takes the company from the scope, and writes the entry and its grant.
      const result = await tx.execute<{ id: string }>(
        sql`select pm_grants.record_manual_attendance(${input.workerId}::uuid, ${input.occurredAt}::timestamptz,
          ${input.direction}::text, ${input.reason}::text, ${caller.userId}::uuid,
          ${input.correctsEventId ?? null}::uuid, ${input.attachmentId ?? null}::uuid) as id`,
      );
      return result.rows[0]?.id ?? '';
    });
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

  /** The file must be one the typist uploaded to this project. */
  private async requireOwnUpload(
    tx: TenantTransaction,
    caller: EntryCaller,
    projectId: string,
    attachmentId: string | undefined,
  ): Promise<void> {
    if (attachmentId === undefined) return;
    const [file] = await tx
      .select({ id: attachments.id })
      .from(attachments)
      .where(
        and(
          eq(attachments.id, attachmentId),
          eq(attachments.projectId, projectId),
          eq(attachments.uploadedBy, caller.userId),
          inArray(attachments.status, ['quarantined', 'clean']),
        ),
      );
    if (file === undefined) {
      throw new AttendanceError(ATTENDANCE_ERROR_REASONS.attachmentUnknown);
    }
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
