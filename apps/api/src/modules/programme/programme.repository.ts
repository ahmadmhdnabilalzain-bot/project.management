/** All SQL of the programme. Every method runs inside the caller's project-scoped transaction. */
import type { ProgrammeActivity, ProgrammeLink, ProgrammeReceipt } from '@pm/contracts';
import { and, asc, eq, getTableColumns, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  organisations,
  participants,
  programme,
  programmeActivity,
  programmeLink,
  wbsNodes,
  wbsProgressConfig,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { BaselineNode } from './baseline.file.js';
import type { Settings } from './programme.state.js';

export interface ProgrammeRow extends Settings {
  readonly ownerOrgId: string;
  readonly rowVersion: number;
  readonly projectFinish: string | null;
}

interface Scope {
  readonly tenantId: string;
  readonly projectId: string;
}

/** Rows per statement: under the 65 535 parameters a statement may bind. */
const BATCH = 1000;

const batches = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / BATCH) }, (_, i) =>
    items.slice(i * BATCH, (i + 1) * BATCH),
  );

/** `SET column = excluded.column` for every column that is not part of the key. */
function replaceAll(table: PgTable, key: readonly string[]): Record<string, SQL> {
  const columns: Record<string, PgColumn> = getTableColumns(table);
  return Object.fromEntries(
    Object.entries(columns)
      .filter(([property]) => !key.includes(property))
      .map(([property, column]) => [property, sql.raw(`excluded."${column.name}"`)]),
  );
}

export class ProgrammeRepository {
  /**
   * Locks the programme for the rest of the transaction: `update` runs changes one after the
   * other, `share` keeps a read of its several tables from seeing two versions.
   */
  async find(
    tx: TenantTransaction,
    projectId: string,
    lock: 'share' | 'update',
  ): Promise<ProgrammeRow | null> {
    const query = tx.select().from(programme).where(eq(programme.projectId, projectId));
    const [row] = await query.for(lock);
    if (row === undefined) return null;
    const { projectStart, dataDate, mustFinishBy, lagCalendar, rowVersion, projectFinish } = row;
    return {
      ownerOrgId: row.ownerOrgId,
      projectStart,
      dataDate,
      mustFinishBy,
      lagCalendar: lagCalendar === 'successor' ? 'successor' : 'predecessor',
      rowVersion,
      projectFinish,
    };
  }

  /** False when the project has one already. */
  async create(
    tx: TenantTransaction,
    scope: Scope,
    values: {
      readonly ownerOrgId: string;
      readonly projectStart: string;
      readonly createdBy: string;
    },
  ): Promise<boolean> {
    const made = await tx
      .insert(programme)
      .values({ ...scope, ...values })
      .onConflictDoNothing()
      .returning({ projectId: programme.projectId });
    return made.length > 0;
  }

  async save(tx: TenantTransaction, receipt: ProgrammeReceipt, settings: Settings): Promise<void> {
    await tx
      .update(programme)
      .set({
        ...settings,
        projectFinish: receipt.projectFinish,
        rowVersion: receipt.rowVersion,
        updatedAt: sql`now()`,
      })
      .where(eq(programme.projectId, receipt.projectId));
  }

  async nodeNames(tx: TenantTransaction, projectId: string) {
    return tx
      .select({
        id: wbsNodes.id,
        parentId: wbsNodes.parentId,
        code: wbsNodes.code,
        nameEn: wbsNodes.nameEn,
        nameAr: wbsNodes.nameAr,
      })
      .from(wbsNodes)
      .where(and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.deletedAt)))
      .orderBy(asc(wbsNodes.depth), asc(wbsNodes.sortOrder), asc(wbsNodes.code));
  }

  /** The live nodes with their progress settings, as the baseline import reads them. */
  async baselineNodes(tx: TenantTransaction, projectId: string): Promise<BaselineNode[]> {
    const result = await tx.execute<BaselineNode & Record<string, unknown>>(sql`
      select n.id, n.parent_id as "parentId", n.code, n.node_type as "nodeType",
             n.name_en as "nameEn", n.name_ar as "nameAr", c.progress_method as method, c.uom,
             c.total_quantity_milli::float8 as "totalQuantityMilli", c.discipline,
             c.responsible_org_id as "responsibleOrgId"
        from ${wbsNodes} n
        left join ${wbsProgressConfig} c
          on c.tenant_id = n.tenant_id and c.wbs_node_id = n.id
       where n.project_id = ${projectId} and n.deleted_at is null
       order by n.depth, n.sort_order, n.code`);
    return result.rows;
  }

  /** The companies with a place on the project, by the name a file gives them. */
  async companies(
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
          isNull(participants.deletedAt),
        ),
      );
  }

  async changeOwner(
    tx: TenantTransaction,
    projectId: string,
    ownerOrgId: string,
    rowVersion: number,
  ): Promise<void> {
    await tx
      .update(programme)
      .set({ ownerOrgId, rowVersion, updatedAt: sql`now()` })
      .where(eq(programme.projectId, projectId));
  }

  async activities(tx: TenantTransaction, projectId: string): Promise<ProgrammeActivity[]> {
    const rows = await tx
      .select()
      .from(programmeActivity)
      .where(eq(programmeActivity.projectId, projectId))
      .orderBy(asc(programmeActivity.earlyStart), asc(programmeActivity.code));
    // `heldByOthers` is the look-ahead's alone (`heldByOthers` below).
    return rows.map(
      ({ tenantId: _tenant, projectId: _project, heldByOthers: _held, calendarRef, ...row }) => ({
        ...row,
        calendarId: calendarRef,
        kind: row.kind as ProgrammeActivity['kind'],
        status: row.status as ProgrammeActivity['status'],
        // The table's checks admit these values only.
        constraintType: row.constraintType as ProgrammeActivity['constraintType'],
        constraint2Type: row.constraint2Type as ProgrammeActivity['constraint2Type'],
      }),
    );
  }

  async links(tx: TenantTransaction, projectId: string): Promise<ProgrammeLink[]> {
    const rows = await tx
      .select()
      .from(programmeLink)
      .where(eq(programmeLink.projectId, projectId))
      .orderBy(asc(programmeLink.successorId), asc(programmeLink.predecessorId));
    return rows.map(({ tenantId: _tenant, projectId: _project, ...row }) => ({
      ...row,
      type: row.type as ProgrammeLink['type'],
    }));
  }

  /** The asked ids that are live WBS nodes of the project. */
  async knownNodes(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(
          eq(wbsNodes.projectId, projectId),
          inArray(wbsNodes.id, [...ids]),
          isNull(wbsNodes.deletedAt),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  /** The asked companies that take part in the project, with or without a login. */
  async knownCompanies(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const rows = await tx
      .select({ id: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.organisationId, [...ids]),
          isNull(participants.deletedAt),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  async upsertActivities(
    tx: TenantTransaction,
    scope: Scope,
    activities: readonly ProgrammeActivity[],
  ): Promise<void> {
    for (const batch of batches(activities)) {
      await tx
        .insert(programmeActivity)
        .values(
          batch.map(({ calendarId, ...activity }) => ({
            ...scope,
            ...activity,
            calendarRef: calendarId,
          })),
        )
        .onConflictDoUpdate({
          target: [programmeActivity.tenantId, programmeActivity.projectId, programmeActivity.id],
          set: replaceAll(programmeActivity, ['tenantId', 'projectId', 'id']),
        });
    }
  }

  /** The database removes their links with them. */
  async removeActivities(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<void> {
    for (const batch of batches(ids)) {
      await tx
        .delete(programmeActivity)
        .where(
          and(eq(programmeActivity.projectId, projectId), inArray(programmeActivity.id, batch)),
        );
    }
  }

  async upsertLinks(
    tx: TenantTransaction,
    scope: Scope,
    links: readonly ProgrammeLink[],
  ): Promise<void> {
    for (const batch of batches(links)) {
      await tx
        .insert(programmeLink)
        .values(batch.map((link) => ({ ...scope, ...link })))
        .onConflictDoUpdate({
          target: [
            programmeLink.tenantId,
            programmeLink.projectId,
            programmeLink.predecessorId,
            programmeLink.successorId,
            programmeLink.type,
          ],
          set: { lagDays: sql`excluded.lag_days` },
        });
    }
  }

  async removeLinks(
    tx: TenantTransaction,
    projectId: string,
    links: readonly ProgrammeLink[],
  ): Promise<void> {
    for (const batch of batches(links)) {
      const ends = batch.map((link) =>
        and(
          eq(programmeLink.predecessorId, link.predecessorId),
          eq(programmeLink.successorId, link.successorId),
          eq(programmeLink.type, link.type),
        ),
      );
      await tx
        .delete(programmeLink)
        .where(and(eq(programmeLink.projectId, projectId), or(...ends)));
    }
  }
}
