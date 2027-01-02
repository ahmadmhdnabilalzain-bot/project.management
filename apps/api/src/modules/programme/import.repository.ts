/** Storage of the programme imports. Every method runs inside the caller's scoped transaction. */
import { and, eq } from 'drizzle-orm';
import { attachments, programme, programmeImport } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export const IMPORT_RECORD_TYPE = 'programme_import';

export type ProgrammeImportRow = typeof programmeImport.$inferSelect;

export class ProgrammeImportRepository {
  async insert(
    tx: TenantTransaction,
    values: typeof programmeImport.$inferInsert,
  ): Promise<ProgrammeImportRow> {
    const [row] = await tx.insert(programmeImport).values(values).returning();
    if (row === undefined) throw new Error('The import insert returned no row.');
    return row;
  }

  /** `lock`: held to commit, so that one import is applied once. */
  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    lock = false,
  ): Promise<ProgrammeImportRow | null> {
    const query = tx
      .select()
      .from(programmeImport)
      .where(and(eq(programmeImport.projectId, projectId), eq(programmeImport.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    return row ?? null;
  }

  async change(
    tx: TenantTransaction,
    row: ProgrammeImportRow,
    values: Pick<ProgrammeImportRow, 'status' | 'attachmentId' | 'report' | 'mapping' | 'fileHash'>,
  ): Promise<ProgrammeImportRow> {
    const [changed] = await tx
      .update(programmeImport)
      .set({ ...values, rowVersion: row.rowVersion + 1 })
      .where(and(eq(programmeImport.projectId, row.projectId), eq(programmeImport.id, row.id)))
      .returning();
    if (changed === undefined) throw new Error(`Import ${row.id} was not updated.`);
    return changed;
  }

  /** The import the programme's content came from, if any. */
  async appliedImportId(tx: TenantTransaction, projectId: string): Promise<string | null> {
    const [row] = await tx
      .select({ id: programme.appliedImportId })
      .from(programme)
      .where(eq(programme.projectId, projectId));
    return row?.id ?? null;
  }

  async markApplied(tx: TenantTransaction, projectId: string, importId: string): Promise<void> {
    await tx
      .update(programme)
      .set({ appliedImportId: importId })
      .where(eq(programme.projectId, projectId));
  }

  /** A file of this import, and only of this one. */
  async file(
    tx: TenantTransaction,
    importId: string,
    attachmentId: string,
  ): Promise<{ status: string; storageKey: string } | null> {
    const [row] = await tx
      .select({ status: attachments.status, storageKey: attachments.storageKey })
      .from(attachments)
      .where(
        and(
          eq(attachments.id, attachmentId),
          eq(attachments.recordType, IMPORT_RECORD_TYPE),
          eq(attachments.recordId, importId),
        ),
      );
    return row ?? null;
  }
}
