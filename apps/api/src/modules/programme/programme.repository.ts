/** All SQL of the programme. Every method runs inside the caller's project-scoped transaction. */
import type {
  ProgrammeActivity,
  ProgrammeCalendar,
  ProgrammeLink,
  ProgrammeReceipt,
} from '@pm/contracts';
import { and, asc, eq, getTableColumns, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  participants,
  programme,
  programmeActivity,
  programmeCalendar,
  programmeLink,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Settings } from './programme.state.js';

export interface ProgrammeRow extends Settings {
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
  /** With `forUpdate`, changes of one programme run one after the other. */
  async find(
    tx: TenantTransaction,
    projectId: string,
    forUpdate = false,
  ): Promise<ProgrammeRow | null> {
    const query = tx.select().from(programme).where(eq(programme.projectId, projectId));
    const [row] = await (forUpdate ? query.for('update') : query);
    if (row === undefined) return null;
    const { projectStart, dataDate, mustFinishBy, lagCalendar, rowVersion, projectFinish } = row;
    return {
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
    values: { readonly projectStart: string; readonly createdBy: string },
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

  async calendars(tx: TenantTransaction, projectId: string): Promise<ProgrammeCalendar[]> {
    const rows = await tx
      .select()
      .from(programmeCalendar)
      .where(eq(programmeCalendar.projectId, projectId))
      .orderBy(asc(programmeCalendar.name), asc(programmeCalendar.id));
    return rows.map(({ id, name, weekdaysOff, holidays, extraWorkingDays }) => ({
      id,
      name,
      weekdaysOff,
      holidays,
      extraWorkingDays,
    }));
  }

  async activities(tx: TenantTransaction, projectId: string): Promise<ProgrammeActivity[]> {
    const rows = await tx
      .select()
      .from(programmeActivity)
      .where(eq(programmeActivity.projectId, projectId))
      .orderBy(asc(programmeActivity.earlyStart), asc(programmeActivity.code));
    return rows.map(({ tenantId: _tenant, projectId: _project, ...row }) => ({
      ...row,
      kind: row.kind as ProgrammeActivity['kind'],
      status: row.status as ProgrammeActivity['status'],
    }));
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
      .where(and(eq(wbsNodes.projectId, projectId), inArray(wbsNodes.id, [...ids])));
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

  async upsertCalendars(
    tx: TenantTransaction,
    scope: Scope,
    calendars: readonly ProgrammeCalendar[],
  ): Promise<void> {
    for (const batch of batches(calendars)) {
      await tx
        .insert(programmeCalendar)
        .values(
          batch.map((calendar) => ({
            ...scope,
            ...calendar,
            weekdaysOff: [...calendar.weekdaysOff],
            holidays: [...calendar.holidays],
            extraWorkingDays: [...calendar.extraWorkingDays],
          })),
        )
        .onConflictDoUpdate({
          target: [programmeCalendar.tenantId, programmeCalendar.projectId, programmeCalendar.id],
          set: replaceAll(programmeCalendar, ['tenantId', 'projectId', 'id']),
        });
    }
  }

  async removeCalendars(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<void> {
    for (const batch of batches(ids)) {
      await tx
        .delete(programmeCalendar)
        .where(
          and(eq(programmeCalendar.projectId, projectId), inArray(programmeCalendar.id, batch)),
        );
    }
  }

  async upsertActivities(
    tx: TenantTransaction,
    scope: Scope,
    activities: readonly ProgrammeActivity[],
  ): Promise<void> {
    for (const batch of batches(activities)) {
      await tx
        .insert(programmeActivity)
        .values(batch.map((activity) => ({ ...scope, ...activity })))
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
    for (const link of links) {
      await tx
        .delete(programmeLink)
        .where(
          and(
            eq(programmeLink.projectId, projectId),
            eq(programmeLink.predecessorId, link.predecessorId),
            eq(programmeLink.successorId, link.successorId),
            eq(programmeLink.type, link.type),
          ),
        );
    }
  }
}
