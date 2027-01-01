/**
 * Opening an import, applying its file and writing it back. A file that cannot be taken leaves the
 * programme as it was and says why in the import's report.
 */
import { randomUUID } from 'node:crypto';
import type {
  ApplyProgrammeImport,
  CreateProgrammeImport,
  ProgrammeImport,
  ProgrammeImportList,
  ProgrammeImportReport,
} from '@pm/contracts';
import {
  type CodePage,
  type FileProgramme,
  readMspXml,
  readXer,
  ScheduleFileError,
  writeMspXml,
  writeXer,
} from '@pm/schedule-files';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { fromFileProgramme, REPORT_LIMITS, shownRef } from './import.from-file.js';
import { datesOf, type ImportMapping } from './import.mapping.js';
import type { ProgrammeImportRepository, ProgrammeImportRow } from './import.repository.js';
import { toImportedProgramme } from './import.to-file.js';
import { ProgrammeError } from './programme.errors.js';
import type { ProgrammeCaller, ProgrammeService } from './programme.service.js';

export interface ImportDeps {
  readonly imports: ProgrammeImportRepository;
  readonly programmes: ProgrammeService;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export interface Applied {
  readonly result: ProgrammeImport;
  readonly rowVersion: number;
}

/** Project XML names its own code page; an XER may need the caller to. */
const read = (
  format: 'xer' | 'xml',
  bytes: Uint8Array,
  codePage: CodePage | undefined,
): FileProgramme => (format === 'xer' ? readXer(bytes, { codePage }) : readMspXml(bytes));

const formatOf = (row: ProgrammeImportRow): 'xer' | 'xml' => (row.format === 'xml' ? 'xml' : 'xer');

const toImport = (row: ProgrammeImportRow): ProgrammeImport => ({
  id: row.id,
  projectId: row.projectId,
  format: formatOf(row),
  status: row.status as ProgrammeImport['status'],
  report: row.report as ProgrammeImportReport | null,
});

/** Refusals of the programme as a whole, which the report carries; anything else is thrown. */
const OF_THE_FILE = new Set([
  'PROGRAMME_CYCLE',
  'PROGRAMME_LINK_INVALID',
  'PROGRAMME_ACTIVITY_INVALID',
  'PROGRAMME_ACTUAL_INVALID',
  'PROGRAMME_CALENDAR_INVALID',
  'PROGRAMME_CALENDAR_IN_USE',
  'PROGRAMME_OUT_OF_RANGE',
  'PROGRAMME_TOO_LARGE',
]);

const refused = (more: Partial<ProgrammeImportReport>): ProgrammeImportReport => ({
  activities: 0,
  links: 0,
  refusal: null,
  faults: [],
  warnings: [],
  ...more,
});

export class ProgrammeImportService {
  constructor(private readonly deps: ImportDeps) {}

  async create(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    input: CreateProgrammeImport,
  ): Promise<ProgrammeImport> {
    await this.deps.programmes.assertMayWrite(tx, caller, projectId);
    await this.deps.programmes.assertOwns(tx, caller, projectId);
    const row = await this.deps.imports.insert(tx, {
      tenantId: caller.tenantId,
      projectId,
      ownerOrgId: caller.orgId,
      format: input.format,
      createdBy: caller.userId,
    });
    return toImport(row);
  }

  async list(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
  ): Promise<ProgrammeImportList> {
    await this.deps.programmes.assertOwns(tx, caller, projectId);
    const rows = await this.deps.imports.latestApplied(tx, projectId);
    return { imports: rows.map(toImport) };
  }

  async get(tx: TenantTransaction, projectId: string, id: string): Promise<ProgrammeImport> {
    return toImport(await this.require(tx, projectId, id));
  }

  /** The stored file of an import; refused unless the scan passed it. */
  async fileOf(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    attachmentId: string | null,
  ): Promise<string> {
    const row = await this.require(tx, projectId, id);
    const wanted = attachmentId ?? row.attachmentId;
    const file = wanted === null ? null : await this.deps.imports.file(tx, row.id, wanted);
    if (file?.status !== 'clean') {
      throw new ProgrammeError('fileUnusable', 'The import has no file that passed the scan.');
    }
    return file.storageKey;
  }

  /** Replaces the programme with what the file says, all of it or nothing. */
  async apply(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    id: string,
    expectedVersion: number,
    input: ApplyProgrammeImport,
    bytes: Uint8Array,
  ): Promise<Applied> {
    await this.deps.programmes.assertMayWrite(tx, caller, projectId);
    const row = await this.require(tx, projectId, id, true);
    if (row.status === 'applied') {
      throw new ProgrammeError('fileUnusable', 'This import was applied already.');
    }
    await this.deps.programmes.assertNode(tx, projectId, input.defaultWbsNodeId);
    const outcome = await this.take(tx, caller, projectId, row, expectedVersion, input, bytes);
    const changed = await this.deps.imports.change(tx, row, {
      status: outcome.mapping === null ? 'invalid' : 'applied',
      attachmentId: input.attachmentId,
      report: outcome.report,
      mapping: outcome.mapping,
    });
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'programme.import_apply',
      recordType: IMPORT_AUDIT_TYPE,
      recordId: row.id,
      after: { projectId, status: changed.status, activities: outcome.report.activities },
    });
    return { result: toImport(changed), rowVersion: outcome.rowVersion };
  }

  private async take(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    row: ProgrammeImportRow,
    expectedVersion: number,
    input: ApplyProgrammeImport,
    bytes: Uint8Array,
  ): Promise<{
    report: ProgrammeImportReport;
    mapping: ImportMapping | null;
    rowVersion: number;
  }> {
    const unchanged = (report: ProgrammeImportReport) => ({
      report,
      mapping: null,
      rowVersion: expectedVersion,
    });
    let file: FileProgramme;
    try {
      file = read(formatOf(row), bytes, input.codePage);
    } catch (error) {
      if (!(error instanceof ScheduleFileError)) throw error;
      const faults = error.faults.map((fault) => ({ ...fault, ref: shownRef(fault.ref) }));
      return unchanged(
        refused({ refusal: error.code, faults: faults.slice(0, REPORT_LIMITS.faults) }),
      );
    }
    const nodes = await this.deps.programmes.nodes(tx, projectId);
    const imported = fromFileProgramme(file, nodes, input.defaultWbsNodeId, randomUUID);
    const { warnings, faults } = imported;
    if (faults.length > 0) return unchanged(refused({ faults, warnings }));
    try {
      const saved = await this.deps.programmes.replace(
        tx,
        caller,
        projectId,
        expectedVersion,
        imported,
      );
      const dates = Object.fromEntries(
        saved.activities.map((activity) => [activity.id, datesOf(activity)]),
      );
      return {
        report: refused({
          activities: imported.activities.length,
          links: imported.links.length,
          warnings,
        }),
        mapping: { ...imported.mapping, dates, codePage: input.codePage },
        rowVersion: saved.rowVersion,
      };
    } catch (error) {
      // Thrown by the calculation, before anything was written.
      if (!(error instanceof ProgrammeError) || !OF_THE_FILE.has(error.code)) throw error;
      return unchanged(refused({ refusal: error.code, warnings }));
    }
  }

  /** What an export of the imported file needs from the database. */
  async forExport(tx: TenantTransaction, caller: ProgrammeCaller, projectId: string, id: string) {
    const row = await this.require(tx, projectId, id);
    if (row.status !== 'applied') {
      throw new ProgrammeError('fileUnusable', 'Only an applied import can be written back.');
    }
    return {
      format: formatOf(row),
      mapping: row.mapping as ImportMapping,
      ...(await this.deps.programmes.forExport(tx, caller, projectId)),
    };
  }

  /** The imported file with what changed since; pure, so that it runs outside the transaction. */
  static writeBack(
    source: Awaited<ReturnType<ProgrammeImportService['forExport']>>,
    original: Uint8Array,
  ): Uint8Array {
    const { format, mapping, programme, nodes } = source;
    const { codePage } = mapping;
    try {
      const was = read(format, original, codePage);
      const target = toImportedProgramme(programme, nodes, mapping, was, format);
      return format === 'xer'
        ? writeXer({ original, codePage, ...target })
        : writeMspXml({ original, ...target }).bytes;
    } catch (error) {
      if (!(error instanceof ScheduleFileError) || error.code !== 'FILE_CANNOT_HOLD') throw error;
      throw new ProgrammeError('fileCannotHold', error.message, { cause: error });
    }
  }

  private async require(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    lock = false,
  ): Promise<ProgrammeImportRow> {
    const row = await this.deps.imports.find(tx, projectId, id, lock);
    if (row === null) throw new ProgrammeError('notFound', 'No such import on this project.');
    return row;
  }
}

const IMPORT_AUDIT_TYPE = 'programme_import';
