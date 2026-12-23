import { and, desc, eq, isNotNull, ne, sql } from 'drizzle-orm';
import {
  attachments,
  baselineDecision,
  baselineImport,
  baselineProgramme,
  baselineProgrammeItem,
  baselineWeekPoint,
  organisations,
  participants,
  progressMethodStep,
  progressNodeUsed,
  projects,
  wbsNodes,
  wbsProgressConfig,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ExistingNode, PlannedLeaf } from './programme.js';
import type { WeekPoint } from './weekly.js';

export type ImportRow = typeof baselineImport.$inferSelect;
export type NewItem = typeof baselineProgrammeItem.$inferInsert;

export interface ImportFile {
  readonly status: string;
  readonly storageKey: string;
}

export interface TreeNodeRow extends ExistingNode {
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly rowVersion: number;
}

const CHUNK = 1000;

/** Storage of the baseline import. Every method runs inside the caller's `withScope`. */
export class BaselineImportRepository {
  async insert(tx: TenantTransaction, row: typeof baselineImport.$inferInsert): Promise<ImportRow> {
    const [inserted] = await tx.insert(baselineImport).values(row).returning();
    if (inserted === undefined) throw new Error('The import insert returned no row.');
    return inserted;
  }

  /** `lock`: held to commit, so that one import is committed once. */
  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    lock = false,
  ): Promise<ImportRow | null> {
    const query = tx
      .select()
      .from(baselineImport)
      .where(and(eq(baselineImport.projectId, projectId), eq(baselineImport.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    return row ?? null;
  }

  async change(
    tx: TenantTransaction,
    row: ImportRow,
    values: Partial<
      Pick<
        ImportRow,
        'status' | 'attachmentId' | 'fileSha256' | 'report' | 'baselineId' | 'weightSetId'
      >
    >,
  ): Promise<ImportRow> {
    const [changed] = await tx
      .update(baselineImport)
      .set({ ...values, rowVersion: row.rowVersion + 1 })
      .where(eq(baselineImport.id, row.id))
      .returning();
    if (changed === undefined) throw new Error(`Import ${row.id} was not updated.`);
    return changed;
  }

  /** A file of this import, and only of this one. */
  async file(
    tx: TenantTransaction,
    importId: string,
    attachmentId: string,
  ): Promise<ImportFile | null> {
    const [row] = await tx
      .select({ status: attachments.status, storageKey: attachments.storageKey })
      .from(attachments)
      .where(
        and(
          eq(attachments.id, attachmentId),
          eq(attachments.recordType, 'baseline_import'),
          eq(attachments.recordId, importId),
        ),
      );
    return row ?? null;
  }

  async nodes(tx: TenantTransaction, projectId: string): Promise<TreeNodeRow[]> {
    const result = await tx.execute<TreeNodeRow & Record<string, unknown>>(sql`
      select n.id, n.parent_id as "parentId", upper(n.code) as code, n.node_type as "nodeType",
             n.name_en as "nameEn", n.name_ar as "nameAr", n.row_version as "rowVersion",
             c.progress_method as method, c.uom, c.responsible_org_id as "responsibleOrgId",
             exists (select 1 from ${progressMethodStep} s
                      where s.wbs_node_id = n.id) as "hasSteps",
             exists (select 1 from ${progressNodeUsed} u
                      where u.wbs_node_id = n.id) as "hasEntries"
        from ${wbsNodes} n
        left join ${wbsProgressConfig} c
          on c.tenant_id = n.tenant_id and c.wbs_node_id = n.id
       where n.project_id = ${projectId} and n.deleted_at is null`);
    return result.rows;
  }

  /** The companies with a place on the project, by the name a file gives them. */
  async organisations(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<{ id: string; name: string }[]> {
    return tx
      .selectDistinct({ id: organisations.id, name: organisations.legalNameEn })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.status, 'active'),
          sql`${participants.deletedAt} is null`,
        ),
      );
  }

  async project(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<{ name: string; code: string | null }> {
    const [row] = await tx
      .select({ name: projects.name, code: projects.code })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (row === undefined) throw new Error(`Project ${projectId} was not found.`);
    return row;
  }

  async saveConfig(
    tx: TenantTransaction,
    key: { tenantId: string; projectId: string; wbsNodeId: string; createdBy: string },
    leaf: PlannedLeaf,
  ): Promise<void> {
    const values = {
      progressMethod: leaf.method,
      uom: leaf.uom,
      totalQuantityMilli: leaf.totalQuantityMilli,
      plannedStart: leaf.plannedStart,
      plannedFinish: leaf.plannedFinish,
      responsibleOrgId: leaf.responsibleOrgId,
      discipline: leaf.discipline,
      totalFloatDays: leaf.totalFloatDays,
    };
    await tx
      .insert(wbsProgressConfig)
      .values({ ...key, ...values })
      .onConflictDoUpdate({
        target: [wbsProgressConfig.tenantId, wbsProgressConfig.wbsNodeId],
        set: values,
      });
  }

  async hasLockedBaseline(tx: TenantTransaction, projectId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: baselineProgramme.id })
      .from(baselineProgramme)
      .where(and(eq(baselineProgramme.projectId, projectId), isNotNull(baselineProgramme.lockedAt)))
      .limit(1);
    return rows.length > 0;
  }

  /** The newest baseline, and what may still be done to it. */
  async newestBaseline(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<{ id: string; locked: boolean; awaiting: boolean } | null> {
    const [newest] = await tx
      .select({ id: baselineProgramme.id, lockedAt: baselineProgramme.lockedAt })
      .from(baselineProgramme)
      .where(eq(baselineProgramme.projectId, projectId))
      .orderBy(desc(baselineProgramme.versionNo))
      .limit(1);
    if (newest === undefined) return null;
    const [last] = await tx
      .select({ decision: baselineDecision.decision })
      .from(baselineDecision)
      .where(
        and(
          eq(baselineDecision.baselineId, newest.id),
          ne(baselineDecision.decision, 'acknowledged'),
        ),
      )
      .orderBy(desc(baselineDecision.decidedAt))
      .limit(1);
    return {
      id: newest.id,
      locked: newest.lockedAt !== null,
      awaiting: last?.decision === 'submitted' || last?.decision === 'no_objection',
    };
  }

  async insertBaseline(
    tx: TenantTransaction,
    values: Omit<typeof baselineProgramme.$inferInsert, 'versionNo'>,
  ): Promise<string> {
    const [last] = await tx
      .select({ version: sql<number>`coalesce(max(${baselineProgramme.versionNo}), 0)::int` })
      .from(baselineProgramme)
      .where(eq(baselineProgramme.projectId, values.projectId));
    const [row] = await tx
      .insert(baselineProgramme)
      .values({ ...values, versionNo: (last?.version ?? 0) + 1 })
      .returning({ id: baselineProgramme.id });
    if (row === undefined) throw new Error('The baseline insert returned no row.');
    return row.id;
  }

  async insertItems(tx: TenantTransaction, items: readonly NewItem[]): Promise<void> {
    for (let from = 0; from < items.length; from += CHUNK) {
      await tx.insert(baselineProgrammeItem).values(items.slice(from, from + CHUNK));
    }
  }

  async replaceWeekPoints(
    tx: TenantTransaction,
    key: { tenantId: string; projectId: string; baselineId: string },
    points: readonly WeekPoint[],
  ): Promise<void> {
    await tx.delete(baselineWeekPoint).where(eq(baselineWeekPoint.baselineId, key.baselineId));
    for (let from = 0; from < points.length; from += CHUNK) {
      await tx
        .insert(baselineWeekPoint)
        .values(points.slice(from, from + CHUNK).map((point) => ({ ...key, ...point })));
    }
  }
}
