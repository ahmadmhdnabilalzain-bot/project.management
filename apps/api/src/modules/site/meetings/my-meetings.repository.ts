import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  meetingAttendees,
  meetings,
  meetingSeries,
  participants,
  projects,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MeetingPosition } from './meeting-cursor.js';

export class MyMeetingsRepository {
  /** The projects where the organisation still has a live seat (RULINGS section 15). */
  async projectsOf(
    tx: TenantTransaction,
    organisationId: string,
  ): Promise<readonly { readonly id: string; readonly name: string }[]> {
    return tx
      .selectDistinct({ id: projects.id, name: projects.name })
      .from(participants)
      .innerJoin(projects, eq(projects.id, participants.projectId))
      .where(
        and(
          eq(participants.organisationId, organisationId),
          eq(participants.accessMode, 'user'),
          inArray(participants.status, ['active', 'suspended']),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(projects.id));
  }

  /**
   * The meetings of one project whose attendee row names this person for this organisation. The
   * same person invited for another company is not this list's business.
   */
  async naming(
    tx: TenantTransaction,
    person: { readonly userId: string; readonly organisationId: string },
    window: { readonly from: string; readonly to: string },
    { after, limit }: { readonly after: MeetingPosition | undefined; readonly limit: number },
  ) {
    return tx
      .select({
        meetingId: meetings.id,
        projectId: meetings.projectId,
        titleEn: meetingSeries.titleEn,
        titleAr: meetingSeries.titleAr,
        scheduledAt: meetings.scheduledAt,
        durationMin: meetingSeries.durationMin,
        venueText: meetings.venueText,
        status: meetings.status,
      })
      .from(meetingAttendees)
      .innerJoin(meetings, eq(meetings.id, meetingAttendees.recordId))
      .innerJoin(meetingSeries, eq(meetingSeries.id, meetings.seriesId))
      .where(
        and(
          eq(meetingAttendees.userId, person.userId),
          eq(meetingAttendees.organisationId, person.organisationId),
          gte(meetings.occurrenceDate, window.from),
          lte(meetings.occurrenceDate, window.to),
          after === undefined
            ? undefined
            : sql`(${meetings.scheduledAt}, ${meetings.id}) > (${after.scheduledAt.toISOString()}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(asc(meetings.scheduledAt), asc(meetings.id))
      .limit(limit);
  }
}
