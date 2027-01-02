import type { ProgressReport, ProgressSnapshot, SnapshotSections } from '@pm/contracts';
import { and, count, desc, eq } from 'drizzle-orm';
import {
  progressReport,
  progressSnapshot,
  progressSnapshotNode,
  progressSnapshotPoint,
  progressSnapshotSection,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { sealedSnapshot } from './snapshot.js';

/** Keeps one statement under the parameter limit of the database. */
const CHUNK = 1_000;

interface Owner {
  readonly tenantId: string;
  readonly projectId: string;
  readonly createdBy: string;
}

export interface NewReport {
  readonly number: string;
  readonly profileKey: ProgressReport['profileKey'];
  readonly periodStart: string;
  readonly periodEnd: string;
}

const REPORT_COLUMNS = {
  id: progressReport.id,
  number: progressReport.number,
  profileKey: progressReport.profileKey,
  profileVersion: progressReport.profileVersion,
  periodStart: progressReport.periodStart,
  periodEnd: progressReport.periodEnd,
  state: progressReport.state,
  rowVersion: progressReport.rowVersion,
  createdBy: progressReport.createdBy,
  snapshotId: progressReport.snapshotId,
  cutoffAt: progressSnapshot.cutoffAt,
  snapshotHash: progressSnapshot.snapshotHash,
};

type ReportRow = Awaited<ReturnType<ProgressReportRepository['rows']>>[number];

function toReport({ snapshotId: _, cutoffAt, ...row }: ReportRow): ProgressReport {
  return {
    ...row,
    profileKey: row.profileKey as ProgressReport['profileKey'],
    state: row.state as ProgressReport['state'],
    cutoffAt: cutoffAt.toISOString(),
  };
}

function chunks<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < rows.length; start += CHUNK) {
    out.push(rows.slice(start, start + CHUNK));
  }
  return out;
}

/**
 * The frozen reports. Every method runs inside the caller's `withScope` transaction. Nothing here
 * updates or deletes: the database refuses both.
 */
export class ProgressReportRepository {
  async count(tx: TenantTransaction, projectId: string): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(progressReport)
      .where(eq(progressReport.projectId, projectId));
    return row?.total ?? 0;
  }

  /** Writes the snapshot and all its rows, in this one transaction. */
  async insertSnapshot(
    tx: TenantTransaction,
    owner: Owner,
    snapshot: ProgressSnapshot,
    hash: string,
  ): Promise<string> {
    const [stored] = await tx
      .insert(progressSnapshot)
      .values({
        ...owner,
        dataDate: snapshot.dataDate,
        cutoffAt: new Date(snapshot.cutoffAt),
        snapshotHash: hash,
        weightSetVersion: snapshot.weightSetVersion,
        baselineVersion: snapshot.baselineVersion,
      })
      .returning({ id: progressSnapshot.id });
    if (stored === undefined) throw new Error('A snapshot insert returned no row.');
    const key = { tenantId: owner.tenantId, projectId: owner.projectId, snapshotId: stored.id };
    const nodes = snapshot.nodes.map(({ nano, ...node }) => ({
      ...key,
      ...node,
      nano: nano === null ? null : BigInt(nano),
    }));
    for (const part of chunks(nodes)) await tx.insert(progressSnapshotNode).values(part);
    const points = snapshot.points.map((point) => ({ ...key, ...point }));
    for (const part of chunks(points)) await tx.insert(progressSnapshotPoint).values(part);
    await tx.insert(progressSnapshotSection).values(
      Object.entries(snapshot.sections).map(([sectionKey, payload]) => ({
        ...key,
        sectionKey,
        payload,
      })),
    );
    return stored.id;
  }

  async insertReport(
    tx: TenantTransaction,
    owner: Owner,
    snapshotId: string,
    report: NewReport,
  ): Promise<string> {
    const [stored] = await tx
      .insert(progressReport)
      .values({ ...owner, ...report, snapshotId })
      .returning({ id: progressReport.id });
    if (stored === undefined) throw new Error('A report insert returned no row.');
    return stored.id;
  }

  /** Newest period first. */
  async list(tx: TenantTransaction, projectId: string): Promise<ProgressReport[]> {
    return (await this.rows(tx, projectId)).map(toReport);
  }

  /** One report and its snapshot, put together again from the stored rows. */
  async find(
    tx: TenantTransaction,
    projectId: string,
    reportId: string,
  ): Promise<{ report: ProgressReport; snapshot: ProgressSnapshot } | null> {
    const [row] = await this.rows(tx, projectId, reportId);
    if (row === undefined) return null;
    return { report: toReport(row), snapshot: await this.snapshot(tx, row.snapshotId) };
  }

  rows(tx: TenantTransaction, projectId: string, reportId?: string) {
    return tx
      .select(REPORT_COLUMNS)
      .from(progressReport)
      .innerJoin(progressSnapshot, eq(progressSnapshot.id, progressReport.snapshotId))
      .where(
        and(
          eq(progressReport.projectId, projectId),
          reportId === undefined ? undefined : eq(progressReport.id, reportId),
        ),
      )
      .orderBy(desc(progressReport.periodEnd), desc(progressReport.number));
  }

  private async snapshot(tx: TenantTransaction, snapshotId: string): Promise<ProgressSnapshot> {
    const [head] = await tx
      .select()
      .from(progressSnapshot)
      .where(eq(progressSnapshot.id, snapshotId));
    if (head === undefined) throw new Error('A report points at a snapshot that is gone.');
    const nodes = await tx
      .select()
      .from(progressSnapshotNode)
      .where(eq(progressSnapshotNode.snapshotId, snapshotId));
    const points = await tx
      .select()
      .from(progressSnapshotPoint)
      .where(eq(progressSnapshotPoint.snapshotId, snapshotId));
    const sections = await tx
      .select()
      .from(progressSnapshotSection)
      .where(eq(progressSnapshotSection.snapshotId, snapshotId));
    return sealedSnapshot({
      projectId: head.projectId,
      dataDate: head.dataDate,
      cutoffAt: head.cutoffAt.toISOString(),
      weightSetVersion: head.weightSetVersion,
      baselineVersion: head.baselineVersion,
      nodes: nodes.map(({ tenantId: _t, projectId: _p, snapshotId: _s, nano, ...node }) => ({
        ...node,
        nano: nano === null ? null : String(nano),
      })),
      points: points.map(({ tenantId: _t, projectId: _p, snapshotId: _s, ...point }) => point),
      sections: Object.fromEntries(
        sections.map((row) => [row.sectionKey, row.payload]),
      ) as SnapshotSections,
    });
  }
}
