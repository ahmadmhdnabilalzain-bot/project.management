/**
 * The structure import from the set-up screens: the same rules as the command, for the person who
 * is signed in. The file is read as CSV, or as an Excel workbook.
 */
import {
  MAX_FAULTS_SHOWN,
  MAX_STRUCTURE_UPLOAD_BYTES,
  type StructureImported,
  type StructurePreview,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { projects } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { importInto, previewStructure, type Project, sha256Of } from './import-structure.js';
import { StructureRefused, type StructureReport } from './import-structure.js';
import { CsvFault, readCsv, type CsvRecord } from './csv.js';
import { readStructureRecords, type StructureFile } from './structure-file.js';
import { isZip, readXlsx } from './xlsx.js';

export interface Importer {
  readonly tenantId: string;
  readonly userId: string;
}

function recordsOf(bytes: Buffer): CsvRecord[] {
  if (bytes.length > MAX_STRUCTURE_UPLOAD_BYTES)
    throw new CsvFault(1, 'The file is too large.', 'tooLarge');
  if (isZip(bytes)) return readXlsx(bytes);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new CsvFault(1, 'The file is not UTF-8. In Excel, save it as "CSV UTF-8".', 'notUtf8');
  }
  return readCsv(text);
}

const read = (bytes: Buffer): StructureFile => readStructureRecords(() => recordsOf(bytes));

const counts = ({
  added,
  renamed,
  companiesSet,
  leavesWithoutCompany,
  notInFile,
}: StructureReport) => ({
  added,
  renamed,
  companiesSet,
  leavesWithoutCompany,
  notInFile,
});

export class StructureImport {
  constructor(
    private readonly database: Database,
    private readonly audit: AuditWriter,
  ) {}

  /** `undefined` when the tenant has no project of this id with a code. */
  private async projectOf(
    tx: TenantTransaction,
    by: Importer,
    projectId: string,
  ): Promise<Project | undefined> {
    const [row] = await tx
      .select({ code: projects.code, name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (row?.code == null) return undefined;
    return {
      tenantId: by.tenantId,
      id: projectId,
      code: row.code,
      name: row.name,
      actorUserId: by.userId,
    };
  }

  /** What the file would do, or what is wrong with it. Nothing is written. */
  async preview(
    by: Importer,
    projectId: string,
    bytes: Buffer,
  ): Promise<StructurePreview | undefined> {
    const project = await this.database.withTenant(by.tenantId, (tx) =>
      this.projectOf(tx, by, projectId),
    );
    if (project === undefined) return undefined;
    const clean = { added: 0, renamed: 0, companiesSet: 0, leavesWithoutCompany: 0, notInFile: 0 };
    try {
      const report = await previewStructure(this.database, project, read(bytes), {
        sha256: sha256Of(bytes),
        audit: this.audit,
      });
      const { entries, exampleRows } = report;
      return { ...counts(report), entries: [...entries], exampleRows, faults: [], faultCount: 0 };
    } catch (error) {
      if (!(error instanceof StructureRefused)) throw error;
      const faults = error.faults.slice(0, MAX_FAULTS_SHOWN).map((found) => ({
        row: found.line,
        column: found.column,
        code: found.code,
        params: { ...found.params },
      }));
      return { ...clean, entries: [], exampleRows: 0, faults, faultCount: error.faults.length };
    }
  }

  /** In the caller's transaction, scoped to the project and to no company. */
  async importIn(
    tx: TenantTransaction,
    by: Importer,
    projectId: string,
    bytes: Buffer,
  ): Promise<StructureImported | undefined> {
    const project = await this.projectOf(tx, by, projectId);
    if (project === undefined) return undefined;
    const report = await importInto(tx, project, read(bytes), {
      execute: true,
      sha256: sha256Of(bytes),
      audit: this.audit,
    });
    return counts(report);
  }
}
