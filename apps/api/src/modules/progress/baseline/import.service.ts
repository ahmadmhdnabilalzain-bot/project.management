import type { BaselineImport, CreateBaselineImport, ImportReport } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { lockPlan } from '../plan-tree.js';
import { ProgressCommandError } from '../progress.errors.js';
import type { ProgressRepository } from '../progress.repository.js';
import type { ProgressCaller } from '../progress.service.js';
import { CsvError } from '../../../platform/csv/csv.js';
import type { ImportFile, ImportRow, BaselineImportRepository } from './import.repository.js';
import type { ProgrammeWriter } from './programme.writer.js';
import { readProgramme, type ProgrammePlan } from './programme.js';
import { readWeekly, type WeeklyPlan } from './weekly.js';

export interface BaselineImportDependencies {
  readonly imports: BaselineImportRepository;
  readonly participants: ProgressRepository;
  readonly writer: ProgrammeWriter;
  readonly audit: Pick<AuditWriter, 'record'>;
}

type Read =
  | { readonly kind: 'programme'; readonly plan: ProgrammePlan }
  | { readonly kind: 'weekly'; readonly plan: WeeklyPlan };

/**
 * The three steps of an import (design §3.1): open it, check its file, write it. Every method runs
 * inside the caller's `withScope` transaction; the file is read before, outside any.
 */
export class BaselineImportService {
  constructor(private readonly deps: BaselineImportDependencies) {}

  async create(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    input: CreateBaselineImport,
  ): Promise<BaselineImport> {
    await this.assertMayWrite(tx, caller, projectId);
    const row = await this.deps.imports.insert(tx, {
      tenantId: caller.tenantId,
      projectId,
      kind: input.kind,
      createdBy: caller.userId,
    });
    return toImport(row);
  }

  async get(tx: TenantTransaction, projectId: string, id: string): Promise<BaselineImport> {
    return toImport(await this.require(tx, projectId, id));
  }

  /** The stored file to read; refused unless the scan passed it. */
  async fileOf(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    attachmentId: string | null,
  ): Promise<ImportFile> {
    const row = await this.require(tx, projectId, id);
    const wanted = attachmentId ?? row.attachmentId;
    const file = wanted === null ? null : await this.deps.imports.file(tx, row.id, wanted);
    if (file?.status !== 'clean') {
      throw new ProgressCommandError(
        'importFileUnusable',
        file === null ? 'No such file on this import.' : `The file is ${file.status}.`,
      );
    }
    return file;
  }

  async validate(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    attachmentId: string,
    file: { readonly bytes: Uint8Array; readonly sha256: string },
  ): Promise<BaselineImport> {
    await this.assertMayWrite(tx, caller, projectId);
    const row = await this.requireOpen(tx, projectId, id);
    let report: ImportReport;
    try {
      report = reportOf(await this.read(tx, row, file.bytes));
    } catch (error) {
      if (!(error instanceof CsvError)) throw error;
      report = {
        rowCount: 0,
        ignoredColumns: [],
        errors: [{ line: error.line ?? 0, column: error.column ?? '', code: error.code }],
        warnings: [],
      };
    }
    const changed = await this.deps.imports.change(tx, row, {
      status: report.errors.length === 0 ? 'valid' : 'invalid',
      attachmentId,
      fileSha256: file.sha256,
      report,
    });
    await this.record(tx, caller, projectId, changed, 'baseline.import_validate');
    return toImport(changed);
  }

  /** Fails closed: any fault in the file as it reads against the tree of now writes nothing. */
  async commit(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    file: { readonly bytes: Uint8Array; readonly sha256: string },
  ): Promise<BaselineImport & { readonly rowVersion: number }> {
    await this.assertMayWrite(tx, caller, projectId);
    await lockPlan(tx, projectId);
    const row = await this.requireOpen(tx, projectId, id);
    if (row.status !== 'valid') {
      throw new ProgressCommandError('importInvalid', 'The file has not passed validation.');
    }
    if (row.fileSha256 !== file.sha256) {
      throw new ProgressCommandError(
        'importFileUnusable',
        'This is not the file that was checked.',
      );
    }
    const read = await this.read(tx, row, file.bytes);
    if (read.plan.errors.length > 0) {
      throw new ProgressCommandError(
        'importInvalid',
        'The project changed since the file was checked. Validate it again.',
      );
    }
    const written =
      read.kind === 'programme'
        ? await this.deps.writer.programme(tx, caller, projectId, row.id, read.plan)
        : await this.deps.writer.weekly(tx, caller, projectId, read.plan);
    const changed = await this.deps.imports.change(tx, row, { status: 'committed', ...written });
    await this.record(tx, caller, projectId, changed, 'baseline.import_commit');
    return toImport(changed);
  }

  private async read(tx: TenantTransaction, row: ImportRow, bytes: Uint8Array): Promise<Read> {
    const nodes = await this.deps.imports.nodes(tx, row.projectId);
    if (row.kind === 'weekly') {
      const root = nodes.find((node) => node.parentId === null);
      const scopes =
        root === undefined
          ? []
          : [{ id: root.id, code: '' }, ...nodes.filter((node) => node.parentId === root.id)];
      return { kind: 'weekly', plan: readWeekly(bytes, scopes) };
    }
    const organisations = await this.deps.imports.organisations(tx, row.projectId);
    return { kind: 'programme', plan: readProgramme(bytes, { nodes, organisations }) };
  }

  /** RULINGS §15: a suspended party reads and does not write. */
  private async assertMayWrite(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
  ): Promise<void> {
    const access = await this.deps.participants.participation(tx, projectId, caller.orgId);
    if (access !== 'write') {
      throw new ProgressCommandError(
        'readOnlyParty',
        'Your organisation may not change anything on this project.',
      );
    }
  }

  private async require(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    lock = false,
  ): Promise<ImportRow> {
    const row = await this.deps.imports.find(tx, projectId, id, lock);
    if (row === null) throw new ProgressCommandError('notFound', 'The import was not found.');
    return row;
  }

  private async requireOpen(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<ImportRow> {
    const row = await this.require(tx, projectId, id, true);
    if (row.status === 'committed') {
      throw new ProgressCommandError('importCommitted', `Import ${row.id} is committed.`);
    }
    return row;
  }

  private async record(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    row: ImportRow,
    action: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'baseline_import',
      recordId: row.id,
      after: {
        projectId,
        kind: row.kind,
        status: row.status,
        fileSha256: row.fileSha256,
        baselineId: row.baselineId,
      },
    });
  }
}

function reportOf({ plan, ...read }: Read): ImportReport {
  return {
    rowCount: plan.rowCount,
    ignoredColumns: [...plan.ignoredColumns],
    errors: [...plan.errors],
    warnings: read.kind === 'programme' ? [...(plan as ProgrammePlan).warnings] : [],
  };
}

function toImport(row: ImportRow): BaselineImport {
  return {
    id: row.id,
    kind: row.kind as BaselineImport['kind'],
    status: row.status as BaselineImport['status'],
    report: row.report as ImportReport | null,
    baselineId: row.baselineId,
    weightSetId: row.weightSetId,
    rowVersion: row.rowVersion,
  };
}
