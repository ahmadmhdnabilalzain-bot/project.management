import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { blockers } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ActivityBlocker, ActivityQuery, CountedBlocker } from './blocker.overview.js';
import { matching, visible } from './blocker.queries.js';
import type { BlockerFilter } from './blocker.repository.js';
import type { BlockerVisibility } from './blocker.visibility.js';

/** The reads behind the counts and the list for an activity, under the register's visibility. */
export class BlockerOverviewRepository {
  /**
   * Every open blocker the caller may see, as the few facts a count needs. A project holds
   * hundreds at most, so they are counted in one place, where the rules can be tested alone.
   */
  async openRows(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    filter: Omit<BlockerFilter, 'limit'>,
  ): Promise<readonly CountedBlocker[]> {
    const rows = await tx
      .select({
        blockingOrgId: blockers.blockingOrgId,
        locationId: blockers.locationId,
        causeClass: blockers.causeClass,
        neededBy: blockers.neededBy,
        raisedOn: sql<string>`to_char(${blockers.createdAt} at time zone 'Asia/Dubai', 'YYYY-MM-DD')`,
      })
      .from(blockers)
      .where(
        and(
          visible(projectId, visibility),
          matching(visibility.orgId, filter),
          eq(blockers.status, 'open'),
        ),
      );
    // The database holds each text column to the values of its type, as for a whole blocker.
    return rows as CountedBlocker[];
  }

  /** The most urgent first. */
  async activityRows(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    { statuses = ['open', 'resolved'], limit, ...place }: ActivityQuery,
  ): Promise<readonly ActivityBlocker[]> {
    const rows = await tx
      .select({
        id: blockers.id,
        ref: blockers.ref,
        status: blockers.status,
        blockingOrgId: blockers.blockingOrgId,
        blockedOrgId: blockers.blockedOrgId,
        neededBy: blockers.neededBy,
        impactLevel: blockers.impactLevel,
      })
      .from(blockers)
      .where(
        and(
          visible(projectId, visibility),
          matching(visibility.orgId, place),
          inArray(blockers.status, [...statuses]),
        ),
      )
      .orderBy(asc(blockers.neededBy), asc(blockers.id))
      .limit(limit);
    return rows as ActivityBlocker[];
  }
}
