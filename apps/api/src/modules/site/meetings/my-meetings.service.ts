import type { MyMeeting, MyMeetingsQuery, MyMeetingsResponse } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import { decodeMeetingCursor, pageOf } from './meeting-cursor.js';
import type { MyMeetingsRepository } from './my-meetings.repository.js';

/**
 * One person's meetings, across projects. Each project is read in its own scope bound to the
 * caller's organisation, so the record grants still decide what exists.
 */
export class MyMeetingsService {
  constructor(
    private readonly database: Pick<Database, 'withTenant' | 'withScope'>,
    private readonly repository: MyMeetingsRepository,
  ) {}

  async list(
    caller: { readonly tenantId: string; readonly userId: string; readonly orgId: string },
    { limit, cursor, ...window }: MyMeetingsQuery,
  ): Promise<MyMeetingsResponse> {
    const { tenantId, userId, orgId } = caller;
    const page = { after: decodeMeetingCursor(cursor), limit: limit + 1 };
    const projects = await this.database.withTenant(tenantId, (tx) =>
      this.repository.projectsOf(tx, orgId),
    );
    const found: MyMeeting[] = [];
    for (const project of projects) {
      const scope = { tenantId, projectId: project.id, partyOrgId: orgId };
      const rows = await this.database.withScope(scope, (tx) =>
        this.repository.naming(tx, { userId, organisationId: orgId }, window, page),
      );
      found.push(
        ...rows.map((row) => ({
          ...row,
          projectName: project.name,
          scheduledAt: row.scheduledAt.toISOString(),
          status: row.status as MyMeeting['status'],
        })),
      );
    }
    // Each project gave its first `limit + 1`, so the first of the merged list are the right ones.
    found.sort(
      (a, b) =>
        a.scheduledAt.localeCompare(b.scheduledAt) || a.meetingId.localeCompare(b.meetingId),
    );
    const { items, nextCursor } = pageOf(found, limit, (meeting) => ({
      scheduledAt: new Date(meeting.scheduledAt),
      id: meeting.meetingId,
    }));
    return { items: [...items], nextCursor };
  }
}
