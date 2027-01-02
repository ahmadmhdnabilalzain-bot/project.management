import type { ClaimRecord, DecisionRecord, WeekValue } from '@pm/progress';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import {
  progressEntry,
  progressSeriesLeaf,
  progressVerification,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface LeafKey {
  readonly tenantId: string;
  readonly projectId: string;
  readonly wbsNodeId: string;
}

export interface LeafChanges {
  readonly claimed: readonly WeekValue[];
  readonly certified: readonly WeekValue[];
}

export interface StoredLeafSeries extends LeafChanges {
  readonly computedAt: Date;
}

export interface LeafLedger {
  readonly claims: readonly ClaimRecord[];
  readonly decisions: readonly DecisionRecord[];
  /** When the newest claim or decision was written; `null` for an empty ledger. */
  readonly newestAt: Date | null;
}

const zip = (weeks: readonly string[], ppm: readonly number[]): WeekValue[] =>
  weeks.map((weekEnding, i) => ({ weekEnding, ppm: ppm[i] ?? 0 }));

const stored = (row: typeof progressSeriesLeaf.$inferSelect): StoredLeafSeries => ({
  claimed: zip(row.claimedWeeks, row.claimedPpm),
  certified: zip(row.certifiedWeeks, row.certifiedPpm),
  computedAt: row.computedAt,
});

/** All SQL of the S-curve read model. Every method runs inside the caller's project scope. */
export class SeriesRepository {
  /**
   * One builder per leaf at a time until the transaction ends, so an older ledger is never written
   * over a newer one. Not the lock of the claim commands: a rebuild blocks no writer.
   */
  async lock(tx: TenantTransaction, wbsNodeId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`progress_series:${wbsNodeId}`}, 0))`,
    );
  }

  async ledger(tx: TenantTransaction, { projectId, wbsNodeId }: LeafKey): Promise<LeafLedger> {
    const claims = await tx
      .select({
        asOfDate: progressEntry.asOfDate,
        entrySeq: progressEntry.entrySeq,
        ppm: progressEntry.claimedPpm,
        at: progressEntry.recordedAt,
      })
      .from(progressEntry)
      .where(and(eq(progressEntry.projectId, projectId), eq(progressEntry.wbsNodeId, wbsNodeId)));
    const decisions = await tx
      .select({
        asOfDate: progressEntry.asOfDate,
        entrySeq: progressEntry.entrySeq,
        ppm: progressVerification.verifiedPpm,
        at: progressVerification.verifiedAt,
      })
      .from(progressVerification)
      .innerJoin(
        progressEntry,
        and(
          eq(progressEntry.projectId, progressVerification.projectId),
          eq(progressEntry.id, progressVerification.entryId),
        ),
      )
      .where(
        and(
          eq(progressVerification.projectId, projectId),
          eq(progressVerification.wbsNodeId, wbsNodeId),
          isNotNull(progressVerification.verifiedPpm),
        ),
      )
      .orderBy(asc(progressVerification.verifiedAt), asc(progressVerification.id));
    const newest = Math.max(0, ...[...claims, ...decisions].map((row) => row.at.getTime()));
    return {
      claims,
      decisions: decisions.map(({ at, ppm, ...claim }, decidedOrder) => ({
        ...claim,
        // Not null by the filter above.
        ppm: ppm ?? 0,
        decidedOn: dubaiDateOf(at),
        decidedOrder,
      })),
      newestAt: newest === 0 ? null : new Date(newest),
    };
  }

  async leaf(tx: TenantTransaction, { wbsNodeId }: LeafKey): Promise<StoredLeafSeries | null> {
    const [row] = await tx
      .select()
      .from(progressSeriesLeaf)
      .where(eq(progressSeriesLeaf.wbsNodeId, wbsNodeId));
    return row === undefined ? null : stored(row);
  }

  async leaves(tx: TenantTransaction, projectId: string): Promise<Map<string, StoredLeafSeries>> {
    const rows = await tx
      .select()
      .from(progressSeriesLeaf)
      .where(eq(progressSeriesLeaf.projectId, projectId));
    return new Map(rows.map((row) => [row.wbsNodeId, stored(row)]));
  }

  async save(tx: TenantTransaction, key: LeafKey, changes: LeafChanges): Promise<void> {
    const values = {
      claimedWeeks: changes.claimed.map((change) => change.weekEnding),
      claimedPpm: changes.claimed.map((change) => change.ppm),
      certifiedWeeks: changes.certified.map((change) => change.weekEnding),
      certifiedPpm: changes.certified.map((change) => change.ppm),
      computedAt: sql`clock_timestamp()`,
    };
    await tx
      .insert(progressSeriesLeaf)
      .values({ ...key, ...values })
      .onConflictDoUpdate({
        target: [progressSeriesLeaf.tenantId, progressSeriesLeaf.wbsNodeId],
        set: values,
      });
  }

  /** Every leaf of the project that has a claim or a stored series, in a stable order. */
  async usedLeaves(tx: TenantTransaction, projectId: string): Promise<string[]> {
    const result = await tx.execute<{ id: string }>(sql`
      select wbs_node_id as id from ${progressEntry} where ${progressEntry.projectId} = ${projectId}
      union
      select wbs_node_id from ${progressSeriesLeaf}
       where ${progressSeriesLeaf.projectId} = ${projectId}
      order by id`);
    return result.rows.map((row) => row.id);
  }
}
