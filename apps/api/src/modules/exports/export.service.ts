/**
 * Asking for an export, reading its state and fetching its file. An export is the business of the
 * person who asked for it and of nobody else: to anyone else it does not exist (ADR-0017 D6).
 */
import { randomUUID } from 'node:crypto';
import {
  type CreateExport,
  createExportRoute,
  documentExportRequestedV1,
  type ExportDownload,
  type ExportJob,
  type ModuleSwitches,
} from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { forbidden } from '../../platform/authz/authz-errors.js';
import type { Outbox } from '../../platform/events/outbox.js';
import {
  fingerprintRequest,
  type IdempotencyResult,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { ObjectStorage } from '../../platform/storage/index.js';
import type { ExportDataset, ExportDatasets, ExportSeat } from './export-dataset.js';
import { CONTENT_TYPES } from './export-file.js';
import { rightsOf } from './export-rights.js';
import { exportNotFound, exportNotReady, formatNotOffered } from './export.errors.js';
import {
  assertWithinLimits,
  type ExportLoad,
  loadElsewhere,
  loadIn,
  takeTurn,
} from './export.limits.js';
import { documentExportJobs } from './export.schema.js';

const ACCEPTED = 202;
/** RULINGS, "Links to files". */
const LINK_SECONDS = 60;

export interface ExportServiceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly datasets: ExportDatasets;
  readonly switches: Pick<ModuleSwitches, 'isEnabled'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly storage: Pick<ObjectStorage, 'presignGet'>;
  readonly clock: Clock;
}

type Row = typeof documentExportJobs.$inferSelect;

const toExportJob = (row: Row): ExportJob => ({
  id: row.id,
  dataset: row.dataset,
  format: row.format,
  locale: row.locale,
  status: row.status,
  failureCode: row.status === 'failed' ? row.failureCode : null,
  rowCount: row.rowCount,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt?.toISOString() ?? null,
});

export class ExportService {
  constructor(private readonly deps: ExportServiceDependencies) {}

  async create(
    seat: ExportSeat,
    keyHeader: string | undefined,
    input: CreateExport,
  ): Promise<IdempotencyResult> {
    const key = parseIdempotencyKey(keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    // Before the key is read, so that a stored answer is not replayed to one who lost the right.
    const dataset = await this.permitted(seat, input.dataset);
    dataset.checkFilters(input.filters);
    if (dataset.formats?.includes(input.format) === false) throw formatNotOffered();
    const { principal, projectId } = seat;
    const elsewhere = await loadElsewhere(this.deps.database, seat, this.deps.clock.now());
    return this.deps.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        scope: seat.scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createExportRoute.path,
          pathParams: { projectId },
          body: input,
        }),
      },
      async (tx) => ({
        status: ACCEPTED,
        headers: { 'content-type': 'application/json' },
        body: toExportJob(await this.queue(tx, seat, input, elsewhere)),
      }),
    );
  }

  async get(seat: ExportSeat, exportId: string): Promise<ExportJob> {
    const job = await this.deps.database.withScope(seat.scope, (tx) =>
      this.own(tx, seat, exportId),
    );
    await this.permitted(seat, job.dataset);
    return toExportJob(job);
  }

  /** The right is asked again: a file made yesterday is not a right that stays (ADR-0017 D7). */
  async download(seat: ExportSeat, exportId: string): Promise<ExportDownload> {
    const job = await this.deps.database.withScope(seat.scope, (tx) =>
      this.own(tx, seat, exportId),
    );
    await this.permitted(seat, job.dataset);
    // A suspended company reads its screens and takes no copy with it.
    if (seat.principal.suspended === true) throw forbidden();
    const { objectKey, expiresAt, format, createdAt, rightsSha256 } = job;
    if (job.status !== 'succeeded') throw exportNotReady();
    if (expiresAt === null || expiresAt <= this.deps.clock.now() || objectKey === null) {
      throw exportNotFound();
    }
    if (rightsSha256 !== rightsOf(seat.principal, seat.scope.participantId)) throw forbidden();
    await this.deps.database.withScope(seat.scope, (tx) =>
      this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: seat.principal.userId,
        action: 'export.downloaded',
        recordType: 'document_export',
        recordId: job.id,
        after: {},
      }),
    );
    const name = `${job.dataset}-${dubaiDateOf(createdAt)}.${format}`;
    const link = await this.deps.storage.presignGet({
      key: objectKey,
      expiresInSeconds: LINK_SECONDS,
      contentDisposition: `attachment; filename="${name}"`,
      responseContentType: CONTENT_TYPES[format],
    });
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  }

  /** The list of a module that is off does not exist. */
  private async permitted(seat: ExportSeat, id: Row['dataset']): Promise<ExportDataset> {
    const dataset = this.deps.datasets[id];
    if (!this.deps.switches.isEnabled(dataset.module)) throw exportNotFound();
    await dataset.authorise(seat);
    return dataset;
  }

  private async own(tx: TenantTransaction, seat: ExportSeat, exportId: string): Promise<Row> {
    const [row] = await tx
      .select()
      .from(documentExportJobs)
      .where(
        and(
          eq(documentExportJobs.id, exportId),
          eq(documentExportJobs.requestedBy, seat.principal.userId),
        ),
      );
    if (row === undefined) throw exportNotFound();
    return row;
  }

  private async queue(
    tx: TenantTransaction,
    seat: ExportSeat,
    input: CreateExport,
    elsewhere: ExportLoad,
  ): Promise<Row> {
    const { principal, projectId } = seat;
    await takeTurn(tx, principal.orgId);
    assertWithinLimits(await loadIn(tx, seat, this.deps.clock.now()), elsewhere);
    const [row] = await tx
      .insert(documentExportJobs)
      .values({
        id: randomUUID(),
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId: principal.orgId,
        requestedBy: principal.userId,
        ...input,
        createdAt: this.deps.clock.now(),
      })
      .returning();
    if (row === undefined) throw new Error('The export job was not written.');
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'export.requested',
      recordType: 'document_export',
      recordId: row.id,
      after: { dataset: row.dataset, format: row.format, filters: row.filters },
    });
    await this.deps.outbox.emit(tx, documentExportRequestedV1, {
      aggregateId: row.id,
      aggregateVersion: 1,
      projectId,
      actor: { type: 'organisation', id: principal.orgId },
      payload: { job_id: row.id, org_id: principal.orgId },
    });
    return row;
  }
}
