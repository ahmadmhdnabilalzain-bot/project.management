import type { MyMeeting, MyMeetingsQuery } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import type { MyMeetingsRepository } from './my-meetings.repository.js';

const MAX_LISTED = 1_000;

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
    window: MyMeetingsQuery,
  ): Promise<readonly MyMeeting[]> {
    const { tenantId, userId, orgId } = caller;
    const projects = await this.database.withTenant(tenantId, (tx) =>
      this.repository.projectsOf(tx, orgId),
    );
    const found: MyMeeting[] = [];
    for (const project of projects) {
      const scope = { tenantId, projectId: project.id, partyOrgId: orgId };
      const rows = await this.database.withScope(scope, (tx) =>
        this.repository.naming(tx, { userId, organisationId: orgId }, window, MAX_LISTED + 1),
      );
      found.push(
        ...rows.map((row) => ({
          ...row,
          projectName: project.name,
          scheduledAt: row.scheduledAt.toISOString(),
          status: row.status as MyMeeting['status'],
        })),
      );
      // Never answer from part of the record.
      if (found.length > MAX_LISTED) {
        throw new RangeError('Too many meetings for one answer; narrow the period.');
      }
    }
    return found.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  }
}
