import type { ClaimRecord, DecisionRecord, WeekValue } from '@pm/progress';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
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

interface ClaimRow extends ClaimRecord {
  readonly wbsNodeId: string;
  readonly at: Date;
}

interface DecisionRow {
  readonly wbsNodeId: string;
  readonly asOfDate: string;
  readonly entrySeq: number;
  readonly ppm: number | null;
  readonly at: Date;
}

/** Groups the rows by leaf. `decisions` come in the order they were taken. */
function ledgersOf(
  claims: readonly ClaimRow[],
  decisions: readonly DecisionRow[],
): Map<string, LeafLedger> {
  const ledgers = new Map<
    string,
    { claims: ClaimRecord[]; decisions: DecisionRecord[]; newestAt: Date | null }
  >();
  const ledgerOf = (wbsNodeId: string, at: Date) => {
    const ledger = ledgers.get(wbsNodeId) ?? { claims: [], decisions: [], newestAt: null };
    if (ledger.newestAt === null || at > ledger.newestAt) ledger.newestAt = at;
    ledgers.set(wbsNodeId, ledger);
    return ledger;
  };
  for (const { wbsNodeId, at, ...claim } of claims) ledgerOf(wbsNodeId, at).claims.push(claim);
  for (const { wbsNodeId, at, ppm, ...claim } of decisions) {
    const ledger = ledgerOf(wbsNodeId, at);
    ledger.decisions.push({
      ...claim,
      // Not null by the filter of the query.
      ppm: ppm ?? 0,
      decidedOn: dubaiDateOf(at),
      decidedOrder: ledger.decisions.length,
    });
  }
  return ledgers;
}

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
    const ledgers = await this.ledgers(tx, projectId, [wbsNodeId]);
    return ledgers.get(wbsNodeId) ?? { claims: [], decisions: [], newestAt: null };
  }

  /** The ledgers of many leaves in two queries. A leaf with nothing recorded is absent. */
  async ledgers(
    tx: TenantTransaction,
    projectId: string,
    wbsNodeIds: readonly string[],
  ): Promise<Map<string, LeafLedger>> {
    if (wbsNodeIds.length === 0) return new Map();
    const claims = await tx
      .select({
        wbsNodeId: progressEntry.wbsNodeId,
        asOfDate: progressEntry.asOfDate,
        entrySeq: progressEntry.entrySeq,
        ppm: progressEntry.claimedPpm,
        at: progressEntry.recordedAt,
      })
      .from(progressEntry)
      .where(
        and(
          eq(progressEntry.projectId, projectId),
          inArray(progressEntry.wbsNodeId, [...wbsNodeIds]),
        ),
      );
    const decisions = await tx
      .select({
        wbsNodeId: progressVerification.wbsNodeId,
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
          inArray(progressVerification.wbsNodeId, [...wbsNodeIds]),
          isNotNull(progressVerification.verifiedPpm),
        ),
      )
      .orderBy(asc(progressVerification.verifiedAt), asc(progressVerification.id));
    return ledgersOf(claims, decisions);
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
