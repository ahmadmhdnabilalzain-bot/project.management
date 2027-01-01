import type { Milestone } from '@pm/contracts';
import type { IsoDate } from '@pm/progress';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { milestone, milestoneActivity } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type StoredMilestone = typeof milestone.$inferSelect & {
  readonly activityIds: readonly string[];
};

export type NewMilestone = typeof milestone.$inferInsert;

type Changeable =
  | 'nameEn'
  | 'nameAr'
  | 'stageKey'
  | 'plannedDate'
  | 'forecastDate'
  | 'certifiedDate'
  | 'certifiedBy'
  | 'certifiedAt';

/** What may change after creation; a field left out or `undefined` stays as it is. */
export type MilestoneChange = { [Key in Changeable]?: NewMilestone[Key] | undefined };

export interface Forecast {
  readonly date: IsoDate | null;
  readonly source: Milestone['forecastSource'];
}

/**
 * The latest forecast finish of the linked activities, else the date typed in (design §4.2). An
 * activity without programme dates has no forecast of its own.
 */
export function forecastOf(
  stored: Pick<StoredMilestone, 'activityIds' | 'forecastDate'>,
  leaves: ReadonlyMap<string, { readonly forecastFinish: IsoDate | null }>,
): Forecast {
  const linked = stored.activityIds.flatMap((id) => leaves.get(id)?.forecastFinish ?? []).sort();
  const latest = linked.at(-1);
  if (latest !== undefined) return { date: latest, source: 'activities' };
  return { date: stored.forecastDate, source: stored.forecastDate === null ? null : 'manual' };
}

/** All SQL of the milestones. Every method runs inside the caller's project scope. */
export class MilestoneRepository {
  /** By planned date, each with its activities. */
  async list(tx: TenantTransaction, projectId: string): Promise<StoredMilestone[]> {
    const rows = await tx
      .select()
      .from(milestone)
      .where(eq(milestone.projectId, projectId))
      .orderBy(asc(milestone.plannedDate), asc(milestone.code));
    return this.withActivities(tx, rows);
  }

  /** The milestone, locked until the transaction ends. */
  async forUpdate(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<StoredMilestone | null> {
    const rows = await tx
      .select()
      .from(milestone)
      .where(and(eq(milestone.projectId, projectId), eq(milestone.id, id)))
      .for('update');
    const [found] = await this.withActivities(tx, rows);
    return found ?? null;
  }

  async count(tx: TenantTransaction, projectId: string): Promise<number> {
    const result = await tx.execute<{ count: number }>(
      sql`select count(*)::int as count from ${milestone} where ${milestone.projectId} = ${projectId}`,
    );
    return result.rows[0]?.count ?? 0;
  }

  async insert(tx: TenantTransaction, values: NewMilestone): Promise<string> {
    const [row] = await tx.insert(milestone).values(values).returning({ id: milestone.id });
    if (row === undefined) throw new Error('An inserted milestone returns its row.');
    return row.id;
  }

  async update(tx: TenantTransaction, id: string, change: MilestoneChange): Promise<void> {
    await tx
      .update(milestone)
      .set({ ...change, rowVersion: sql`${milestone.rowVersion} + 1`, updatedAt: sql`now()` })
      .where(eq(milestone.id, id));
  }

  async replaceActivities(
    tx: TenantTransaction,
    key: { readonly tenantId: string; readonly projectId: string; readonly milestoneId: string },
    activityIds: readonly string[],
  ): Promise<void> {
    await tx.delete(milestoneActivity).where(eq(milestoneActivity.milestoneId, key.milestoneId));
    if (activityIds.length === 0) return;
    await tx
      .insert(milestoneActivity)
      .values(activityIds.map((wbsNodeId) => ({ ...key, wbsNodeId })));
  }

  private async withActivities(
    tx: TenantTransaction,
    rows: readonly (typeof milestone.$inferSelect)[],
  ): Promise<StoredMilestone[]> {
    if (rows.length === 0) return [];
    const links = await tx
      .select()
      .from(milestoneActivity)
      .where(
        inArray(
          milestoneActivity.milestoneId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(milestoneActivity.wbsNodeId));
    const byMilestone = new Map<string, string[]>();
    for (const link of links) {
      byMilestone.set(link.milestoneId, [
        ...(byMilestone.get(link.milestoneId) ?? []),
        link.wbsNodeId,
      ]);
    }
    return rows.map((row) => ({ ...row, activityIds: byMilestone.get(row.id) ?? [] }));
  }
}
