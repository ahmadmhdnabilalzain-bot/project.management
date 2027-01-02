import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import {
  attendanceColumnMappings,
  attendanceEvents,
  attendanceImportRecords,
  attendanceImports,
  attendanceIngest,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { ScanFailedError } from '../attachments/scan/virus-scanner.js';
import type { BytesScan } from '../attachments/scan/bytes-scan.js';
import { DeviceFileError, type DeviceFileRow, readDeviceFile } from './device-file.js';
import {
  type AttendanceImport,
  IMPORT_CONTENT_TYPE,
  type UploadImportQuery,
} from './import.contract.js';
import { type DeviceMappings } from './device-mappings.js';
import { IMPORT_ERROR_REASONS, ImportError, refusedAsImportError } from './import.errors.js';
import type { ImportCaller } from './import.scope.js';
import type { ImportStatus } from './vocabulary.js';

interface ImportedFile {
  readonly caller: ImportCaller;
  readonly projectId: string;
  readonly deviceId: string;
  readonly importId: string;
}

function* chunks<T>(items: readonly T[]): Generator<T[]> {
  for (let from = 0; from < items.length; from += INSERT_CHUNK) {
    yield items.slice(from, from + INSERT_CHUNK);
  }
}

const RECORD_TYPE = 'attendance_import';
const INSERT_CHUNK = 500;
/** As for a hand entry: a time may not lie ahead of the server. */
const FUTURE_TOLERANCE_MS = 5 * 60_000;

const sha256 = (value: string | Uint8Array): Buffer => createHash('sha256').update(value).digest();

/** A file that passed the scan and reads as text. */
export interface ScreenedFile {
  readonly text: string;
  readonly hash: string;
}

/**
 * A terminal's file taken in by one person and decided by another (design 06 section 5.4). Every
 * method except `screenFile` runs inside the caller's transaction, in `importScope`, so a refusal
 * leaves nothing behind. No name reaches a log or an audit event: a file holds none.
 */
export class AttendanceImportService {
  constructor(
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly scanner: Pick<BytesScan, 'scan'>,
    private readonly clock: Clock,
    private readonly mappings: DeviceMappings,
  ) {}

  /** Scans the bytes and decodes them. Talks to storage and the scanner, so no transaction is open. */
  async screenFile(
    scope: { tenantId: string; projectId: string },
    bytes: Uint8Array,
  ): Promise<ScreenedFile> {
    let verdict;
    try {
      verdict = await this.scanner.scan(
        { tenantId: scope.tenantId, ownerId: scope.projectId },
        { bytes, contentType: IMPORT_CONTENT_TYPE },
      );
    } catch (error) {
      if (!(error instanceof ScanFailedError)) throw error;
      throw new ImportError(IMPORT_ERROR_REASONS.scanUnavailable, { cause: error });
    }
    if (verdict.outcome !== 'clean') {
      throw new ImportError(IMPORT_ERROR_REASONS.fileRefused);
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { text, hash: sha256(bytes).toString('hex') };
    } catch (error) {
      throw new ImportError(IMPORT_ERROR_REASONS.fileInvalid, {
        cause: error,
        clientParams: { fault: 'ENCODING' },
      });
    }
  }

  async upload(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    query: UploadImportQuery,
    file: ScreenedFile,
  ): Promise<AttendanceImport> {
    const device = await this.mappings.ownDevice(tx, caller, projectId, query.deviceId);
    if (device.status !== 'active') throw new ImportError(IMPORT_ERROR_REASONS.deviceNotActive);
    const rows = await this.readRows(tx, projectId, query, file.text);
    const refs = await this.workerRefs(tx, projectId, query.deviceId, rows);

    const id = randomUUID();
    await refusedAsImportError(() =>
      tx.insert(attendanceImports).values({
        id,
        tenantId: caller.tenantId,
        projectId,
        deviceId: query.deviceId,
        ownerOrgId: caller.orgId,
        columnMappingId: query.columnMappingId,
        fileHash: file.hash,
        rowCount: rows.length,
        // Known only once the events are made, below.
        unknownPeople: 0,
        uploadedBy: caller.userId,
      }),
    );
    const at = { caller, projectId, deviceId: query.deviceId, importId: id };
    const seqs = await this.claimRecords(tx, at, rows);
    await this.store(tx, at, rows, refs, seqs);
    await tx
      .update(attendanceImports)
      .set({ unknownPeople: await this.unknownPeople(tx, query.deviceId, refs, seqs) })
      .where(eq(attendanceImports.id, id));
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'attendance.import_uploaded',
      recordType: RECORD_TYPE,
      recordId: id,
      after: { deviceId: query.deviceId, fileSha256: file.hash, rowCount: rows.length },
    });
    return this.require(tx, caller, projectId, id);
  }

  async decide(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    importId: string,
    decision: Exclude<ImportStatus, 'pending_cosign'>,
  ): Promise<AttendanceImport> {
    await refusedAsImportError(() =>
      tx.execute(
        sql`select pm_grants.decide_attendance_import(${importId}::uuid, ${decision}::text, ${caller.userId}::uuid)`,
      ),
    );
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'attendance.import_decided',
      recordType: RECORD_TYPE,
      recordId: importId,
      after: { decision },
    });
    return this.require(tx, caller, projectId, importId);
  }

  /** One page of the caller’s company’s imports, newest first, from after a position. */
  async list(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    { limit, after }: { limit: number; after?: InstantPosition },
  ): Promise<{ data: AttendanceImport[]; next: InstantPosition | null }> {
    const rows = await tx
      .select({
        ...getTableColumns(attendanceImports),
        position: exactInstant(attendanceImports.uploadedAt),
      })
      .from(attendanceImports)
      .where(
        and(
          eq(attendanceImports.projectId, projectId),
          after === undefined
            ? undefined
            : sql`(${attendanceImports.uploadedAt}, ${attendanceImports.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(attendanceImports.uploadedAt), desc(attendanceImports.id))
      .limit(limit + 1);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      data: shown.map((row) => toImport(row, caller)),
      next: rows.length > limit && last !== undefined ? { at: last.position, id: last.id } : null,
    };
  }

  private async readRows(
    tx: TenantTransaction,
    projectId: string,
    query: UploadImportQuery,
    text: string,
  ): Promise<DeviceFileRow[]> {
    const [stored] = await tx
      .select({ mapping: attendanceColumnMappings.mapping })
      .from(attendanceColumnMappings)
      .where(
        and(
          eq(attendanceColumnMappings.projectId, projectId),
          eq(attendanceColumnMappings.deviceId, query.deviceId),
          eq(attendanceColumnMappings.id, query.columnMappingId),
        ),
      );
    if (stored === undefined) throw new ImportError(IMPORT_ERROR_REASONS.mappingUnknown);
    let rows;
    try {
      rows = readDeviceFile(text, stored.mapping);
    } catch (error) {
      if (!(error instanceof DeviceFileError)) throw error;
      throw invalidRow(error.code, error.line, error);
    }
    const latest = this.clock.now().getTime() + FUTURE_TOLERANCE_MS;
    const ahead = rows.find((row) => row.deviceTime.getTime() > latest);
    if (ahead !== undefined) throw invalidRow('TIME', ahead.line);
    return rows;
  }

  /** What each row says about the person: the mapped worker, otherwise the terminal's own id. */
  private async workerRefs(
    tx: TenantTransaction,
    projectId: string,
    deviceId: string,
    rows: readonly DeviceFileRow[],
  ): Promise<string[]> {
    const map = new Map(
      (await this.mappings.entries(tx, projectId, deviceId)).map((entry) => [
        entry.externalPersonId,
        entry.workerId,
      ]),
    );
    return rows.map((row) => map.get(row.externalPersonId) ?? row.externalPersonId);
  }

  /** The rows go through the same inbox and the same function as a device's own events. */
  /** Takes the file's record numbers, and answers the inbox number of each row, in file order. */
  private async claimRecords(
    tx: TenantTransaction,
    at: ImportedFile,
    rows: readonly DeviceFileRow[],
  ): Promise<number[]> {
    const claimed = new Map<number, number>();
    for (const chunk of chunks(rows)) {
      const taken = await tx
        .insert(attendanceImportRecords)
        .values(
          chunk.map((row) => ({
            tenantId: at.caller.tenantId,
            projectId: at.projectId,
            deviceId: at.deviceId,
            ownerOrgId: at.caller.orgId,
            importId: at.importId,
            recordNumber: row.recordNumber,
          })),
        )
        .onConflictDoNothing()
        .returning({
          recordNumber: attendanceImportRecords.recordNumber,
          rowNo: attendanceImportRecords.rowNo,
        });
      for (const record of taken) claimed.set(record.recordNumber, -record.rowNo);
    }
    return rows.map((row) => {
      const seq = claimed.get(row.recordNumber);
      if (seq === undefined) throw invalidRow('RECORD_NUMBER_KNOWN', row.line);
      return seq;
    });
  }

  /** The rows go through the same inbox and the same function as a device's own scans. */
  private async store(
    tx: TenantTransaction,
    at: ImportedFile,
    rows: readonly DeviceFileRow[],
    refs: readonly string[],
    seqs: readonly number[],
  ): Promise<void> {
    const receivedAt = this.clock.now();
    const values = rows.map((row, index) => ({
      tenantId: at.caller.tenantId,
      projectId: at.projectId,
      deviceId: at.deviceId,
      deviceSeq: seqs[index] ?? 0,
      batchId: at.importId,
      importId: at.importId,
      payloadHash: sha256(JSON.stringify([at.importId, row.line])),
      workerRef: refs[index] ?? row.externalPersonId,
      deviceTime: row.deviceTime,
      receivedAt,
      direction: row.direction,
      // A terminal's file is its vendor's word: approved, it counts as vendor asserted.
      verificationMethod: 'card',
      skewSeconds: Math.round((row.deviceTime.getTime() - receivedAt.getTime()) / 1000),
      skewFlagged: false,
    }));
    for (const chunk of chunks(values)) await tx.insert(attendanceIngest).values(chunk);
    await tx.execute(
      sql`select pm_grants.record_attendance_event(${at.deviceId}::uuid, n.seq)
        from unnest(${sql.param(seqs)}::bigint[]) as n(seq)`,
    );
  }

  /** The people of the file whom the event function found on no roster of the project. */
  private async unknownPeople(
    tx: TenantTransaction,
    deviceId: string,
    refs: readonly string[],
    seqs: readonly number[],
  ): Promise<number> {
    const unmapped = await tx
      .select({ deviceSeq: attendanceEvents.deviceSeq })
      .from(attendanceEvents)
      .where(
        and(
          eq(attendanceEvents.deviceId, deviceId),
          inArray(attendanceEvents.deviceSeq, [...seqs]),
          eq(attendanceEvents.unverifiedReason, 'WORKER_UNMAPPED'),
        ),
      );
    const unknown = new Set(unmapped.map((event) => event.deviceSeq));
    return new Set(refs.filter((_, index) => unknown.has(seqs[index] ?? 0))).size;
  }

  private async require(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    importId: string,
  ): Promise<AttendanceImport> {
    const [row] = await tx
      .select()
      .from(attendanceImports)
      .where(and(eq(attendanceImports.projectId, projectId), eq(attendanceImports.id, importId)));
    if (row === undefined) throw new ImportError(IMPORT_ERROR_REASONS.notFound);
    return toImport(row, caller);
  }
}

const invalidRow = (fault: string, row: number | undefined, cause?: unknown): ImportError =>
  new ImportError(IMPORT_ERROR_REASONS.fileInvalid, {
    cause,
    clientParams: row === undefined ? { fault } : { fault, row },
  });

const toImport = (
  row: typeof attendanceImports.$inferSelect,
  caller: ImportCaller,
): AttendanceImport => ({
  id: row.id,
  deviceId: row.deviceId,
  status: row.status as ImportStatus,
  rowCount: row.rowCount,
  unknownPeople: row.unknownPeople,
  uploadedAt: row.uploadedAt.toISOString(),
  uploadedByCaller: row.uploadedBy === caller.userId,
});
