import { randomBytes, randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type CalendarService, civilDate } from '../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/index.js';
import type {
  NumberingService,
  PartyShortCodes,
  RecordNumber,
} from '../../../platform/numbering/index.js';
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

/**
 * `<counter>-<project>-<seq>` from the allocator reads `MOM-<project>-<chair>-<series>-<seq>`
 * (design 03 section 2.6, plus the chair's short code: two chairs may use one series code).
 */
export function meetingRef(
  formatted: string,
  { numberingPrefix, code }: Pick<SeriesRow, 'numberingPrefix' | 'code'>,
  chairCode: string,
): string {
  const cut = formatted.lastIndexOf('-');
  const project = formatted.slice(numberingPrefix.length + 1, cut);
  return `MOM-${project}-${chairCode}-${code}${formatted.slice(cut)}`;
}

/**
 * Who makes a meeting: the signed-in person by their id, or the system, whose rows still name the
 * person who started the series.
 */
export type MadeBy = string | { readonly systemFor: string };

const userOf = (by: MadeBy): string => (typeof by === 'string' ? by : by.systemFor);
const grantActor = (by: MadeBy) => (typeof by === 'string' ? { userId: by } : ('system' as const));

export interface GrantedRecord {
  readonly recordType: 'meeting_series' | 'meeting';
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
    private readonly shortCodes: Pick<PartyShortCodes, 'issue'>,
  ) {}

  /** The originator first: until it exists the chair cannot read what it just wrote. */
  async grantRecord(
    tx: TenantTransaction,
    by: MadeBy,
    { recordType, recordId, chairOrgId }: GrantedRecord,
    addressees: readonly string[],
  ): Promise<void> {
    await this.grants.grant(tx, grantActor(by), {
      recordType,
      recordId,
      orgId: chairOrgId,
      grantRole: 'originator',
    });
    for (const orgId of addressees) {
      await this.grants.grant(tx, grantActor(by), {
        recordType,
        recordId,
        orgId,
        grantRole: 'addressee',
      });
    }
  }

  /**
   * A meeting and its series, both: a company that could open the meeting and not read its series
   * would get an error. Safe to repeat.
   */
  async address(
    tx: TenantTransaction,
    by: MadeBy,
    meeting: { readonly id: string; readonly seriesId: string; readonly chairOrgId: string },
    addressees: readonly string[],
  ): Promise<void> {
    const { id, seriesId, chairOrgId } = meeting;
    await this.grantRecord(
      tx,
      by,
      { recordType: 'meeting_series', recordId: seriesId, chairOrgId },
      addressees,
    );
    await this.grantRecord(tx, by, { recordType: 'meeting', recordId: id, chairOrgId }, addressees);
  }

  /**
   * The next number of one series: gap-free, from the shared allocator. Call it before anything that audits in the same transaction
   * (numbering lock order).
   */
  async allocate(
    tx: TenantTransaction,
    projectId: string,
    series: Pick<SeriesRow, 'code' | 'numberingPrefix' | 'ownerOrgId'>,
  ): Promise<RecordNumber> {
    const number = await this.numbering.allocateNumber(tx, {
      projectId,
      series: series.numberingPrefix,
    });
    const chairCode = await this.shortCodes.issue(tx, {
      projectId,
      organisationId: series.ownerOrgId,
    });
    return { value: number.value, formatted: meetingRef(number.formatted, series, chairCode) };
  }

  async create(
    tx: TenantTransaction,
    by: MadeBy,
    series: SeriesRow & { readonly chairOrgId: string },
    date: string,
    number: RecordNumber,
    invitees: readonly InviteeRow[],
    participants: ReadonlyMap<string, { readonly hasLogin: boolean }>,
  ): Promise<string> {
    const id = randomUUID();
    const calendar = await this.calendar.forTenant(tx);
    const { tenantId, projectId, ownerOrgId, chairOrgId } = series;
    await this.meetings.insertMeeting(tx, {
      id,
      tenantId,
      projectId,
      ownerOrgId,
      seriesId: series.id,
      sequenceNo: number.value,
      ref: number.formatted,
      occurrenceDate: date,
      slotDate: date,
      scheduledAt: siteInstant(date, series.defaultTime),
      needsMove: !calendar.isWorkingDay(civilDate(date)),
      venueText: series.venueText,
      onlineLink: series.onlineLink,
      createdBy: userOf(by),
      updatedBy: userOf(by),
    });
    await this.address(
      tx,
      by,
      { id, seriesId: series.id, chairOrgId },
      grantedInvitees(invitees, participants, chairOrgId),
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
      ...(typeof by === 'string'
        ? { actorType: 'user' as const, actorId: by }
        : { actorType: 'system' as const }),
      action: 'meeting.generated',
      recordType: 'meeting',
      recordId: id,
      after: { seriesId: series.id, ref: number.formatted, date },
    });
    return id;
  }
}
