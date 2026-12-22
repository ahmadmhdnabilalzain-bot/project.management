import { randomBytes, randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type CalendarService, civilDate } from '../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/index.js';
import type { NumberingService, RecordNumber } from '../../../platform/numbering/index.js';
import type { InviteeRow, MeetingRepository, SeriesRow } from './meeting.repository.js';

/** Asia/Dubai has no daylight saving, so a site time converts with a fixed offset. */
export const siteInstant = (date: string, time: string): Date =>
  new Date(`${date}T${time.slice(0, 5)}:00+04:00`);

/**
 * The organisations to grant: every invited one that has a login, but the chair, which is the
 * originator. A company recorded without a login is invited and never granted.
 */
export const grantedInvitees = (
  invitees: readonly Pick<InviteeRow, 'organisationId'>[],
  participants: ReadonlyMap<string, { readonly hasLogin: boolean }>,
  chairOrgId: string,
): readonly string[] =>
  [...new Set(invitees.map((invitee) => invitee.organisationId))].filter(
    (id) => id !== chairOrgId && participants.get(id)?.hasLogin === true,
  );

/**
 * A counter key of its own for one series, never derived from anything a user chose: two chairs
 * may use the same code, and neither may learn that from the other's numbers. Starts with `M`,
 * ten characters, the numbering service's limit.
 */
export const newNumberingPrefix = (): string =>
  `M${BigInt(`0x${randomBytes(8).toString('hex')}`)
    .toString(36)
    .toUpperCase()
    .padStart(9, '0')
    .slice(-9)}`;

/** `<counter>-<project>-<seq>` from the allocator reads `MOM-<project>-<code>-<seq>` (design 03 2.6). */
export function meetingRef(formatted: string, numberingPrefix: string, code: string): string {
  const cut = formatted.lastIndexOf('-');
  return `MOM-${formatted.slice(numberingPrefix.length + 1, cut)}-${code}${formatted.slice(cut)}`;
}

export interface GrantedRecord {
  readonly recordType: 'meeting_series' | 'meeting' | 'agenda_item';
  readonly recordId: string;
  readonly chairOrgId: string;
}

/** Creates one occurrence of a series inside the caller's transaction. */
export class MeetingGenerator {
  constructor(
    private readonly meetings: MeetingRepository,
    private readonly numbering: Pick<NumberingService, 'allocateNumber'>,
    private readonly grants: Pick<RecordGrantService, 'grant'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly calendar: Pick<CalendarService, 'forTenant'>,
  ) {}

  /** The originator first: until it exists the chair cannot read what it just wrote. */
  async grantRecord(
    tx: TenantTransaction,
    userId: string,
    { recordType, recordId, chairOrgId }: GrantedRecord,
    addressees: readonly string[],
  ): Promise<void> {
    await this.grants.grant(
      tx,
      { userId },
      { recordType, recordId, orgId: chairOrgId, grantRole: 'originator' },
    );
    for (const orgId of addressees) {
      await this.grants.grant(
        tx,
        { userId },
        { recordType, recordId, orgId, grantRole: 'addressee' },
      );
    }
  }

  /**
   * The next number of one series: gap-free, from the shared allocator. Call it before anything that audits in the same transaction
   * (numbering lock order).
   */
  async allocate(
    tx: TenantTransaction,
    projectId: string,
    { code, numberingPrefix }: Pick<SeriesRow, 'code' | 'numberingPrefix'>,
  ): Promise<RecordNumber> {
    const number = await this.numbering.allocateNumber(tx, { projectId, series: numberingPrefix });
    return {
      value: number.value,
      formatted: meetingRef(number.formatted, numberingPrefix, code),
    };
  }

  async create(
    tx: TenantTransaction,
    userId: string,
    series: SeriesRow,
    date: string,
    number: RecordNumber,
    invitees: readonly InviteeRow[],
    participants: ReadonlyMap<string, { readonly hasLogin: boolean }>,
  ): Promise<string> {
    const id = randomUUID();
    const calendar = await this.calendar.forTenant(tx);
    const { tenantId, projectId, ownerOrgId } = series;
    await this.meetings.insertMeeting(tx, {
      id,
      tenantId,
      projectId,
      ownerOrgId,
      seriesId: series.id,
      sequenceNo: number.value,
      ref: number.formatted,
      occurrenceDate: date,
      scheduledAt: siteInstant(date, series.defaultTime),
      needsMove: !calendar.isWorkingDay(civilDate(date)),
      venueText: series.venueText,
      onlineLink: series.onlineLink,
      createdBy: userId,
      updatedBy: userId,
    });
    await this.grantRecord(
      tx,
      userId,
      { recordType: 'meeting', recordId: id, chairOrgId: ownerOrgId },
      grantedInvitees(invitees, participants, ownerOrgId),
    );
    await this.meetings.insertAttendees(
      tx,
      invitees.map((invitee) => ({
        tenantId,
        projectId,
        ownerOrgId,
        recordId: id,
        organisationId: invitee.organisationId,
        userId: invitee.userId,
        roleLabel: invitee.roleLabel,
      })),
    );
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'meeting.generated',
      recordType: 'meeting',
      recordId: id,
      after: { seriesId: series.id, ref: number.formatted, date },
    });
    return id;
  }
}
