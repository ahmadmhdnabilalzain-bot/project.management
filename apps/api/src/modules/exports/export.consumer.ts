/**
 * Makes an export that was asked for. The job carries no rights: the person's seat is read again,
 * by the code that reads it at sign-in, and the list is read as that seat.
 */
import { createHash } from 'node:crypto';
import {
  DOCUMENT_GENERATION_ERROR_CODES,
  documentExportRequestedV1,
  EXPORT_FAILURE_CODES,
  EXPORT_LIFETIME_DAYS,
  MAX_EXPORT_BYTES,
  MAX_EXPORT_ROWS,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { DocumentJobStorage } from '../../platform/documents/jobs/deferred-document-jobs.js';
import type { DocumentRenderer } from '../../platform/documents/renderer/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { EffectFailure } from '../../platform/events/consumers/effect-failure.js';
import type { ConsumedEvent } from '../../platform/events/consumers/handler.js';
import { createTableJobStore } from '../../platform/events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../platform/events/consumers/outside-effect.js';
import type { Clock } from '../../platform/events/clock.js';
import { type ParticipationRepository, principalFor } from '../auth-session/index.js';
import type { ExportDatasets, ExportSeat } from './export-dataset.js';
import { CONTENT_TYPES, writeExportFile } from './export-file.js';
import { exportKeyFor } from './export-key.js';
import { rightsOf } from './export-rights.js';
import { documentExportJobs } from './export.schema.js';

export const DOCUMENT_EXPORT_CONSUMER = 'documents.export';

const TIMEOUT_MS = 150_000;
const LEASE_MS = 180_000;
const DAY_MS = 86_400_000;

export interface ExportConsumerDependencies {
  readonly database: ScopedDatabase;
  readonly participations: Pick<
    ParticipationRepository,
    'loadParticipation' | 'findProfile' | 'findProjectLabel'
  >;
  readonly datasets: ExportDatasets;
  readonly renderer: Pick<DocumentRenderer, 'render'>;
  readonly storage: Pick<DocumentJobStorage, 'put'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
  /** Only a test makes it smaller, to reach the refusal of a large file. */
  readonly maxBytes?: number;
}

type Job = typeof documentExportJobs.$inferSelect;

interface Made {
  readonly objectKey: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly rowCount: number;
  /** What the person's roles and limits were when the rows were read. */
  readonly rightsSha256: string;
}

const accessLost = (cause?: unknown): EffectFailure =>
  new EffectFailure(EXPORT_FAILURE_CODES.accessLost, { retryable: false, cause });

/** The seat and the names a file is headed with, or a refusal when the person has no seat now. */
async function seatOf(deps: ExportConsumerDependencies, job: Job) {
  const { tenantId, projectId, requestedBy, ownerOrgId } = job;
  const found = await deps.database.withTenant(tenantId, async (tx) => ({
    seat: await deps.participations.loadParticipation(tx, tenantId, requestedBy, projectId),
    profile: await deps.participations.findProfile(tx, requestedBy),
    project: await deps.participations.findProjectLabel(tx, projectId),
  }));
  const built = found.seat === null ? null : principalFor(found.seat);
  const { profile, project } = found;
  // The same person on the same project for another company is another reader.
  if (
    built?.principal.orgId !== ownerOrgId ||
    built.principal.suspended === true ||
    profile === null ||
    project === null
  ) {
    throw accessLost();
  }
  const company = profile.organisations.find((held) => held.organisationId === ownerOrgId);
  if (built.scope.participantId === undefined || company === undefined) throw accessLost();
  const seat: ExportSeat = {
    principal: built.principal,
    scope: { ...built.scope, participantId: built.scope.participantId },
    projectId,
  };
  return {
    seat,
    projectName: project.name,
    companyName: company.name,
    person: profile.displayName,
  };
}

const tooLarge = (): EffectFailure =>
  new EffectFailure(DOCUMENT_GENERATION_ERROR_CODES.docgenExportTooLarge, { retryable: false });

/** A refusal of the list is final: the person's rights do not come back by trying again. */
function refused(error: unknown): never {
  if (error instanceof DomainError && error.status < 500) throw accessLost(error);
  throw error;
}

async function make(
  deps: ExportConsumerDependencies,
  job: Job,
  signal: AbortSignal,
): Promise<Made> {
  const { seat, projectName, companyName, person } = await seatOf(deps, job);
  const dataset = deps.datasets[job.dataset];
  const { filters, locale, format } = job;
  await dataset.authorise(seat).catch(refused);
  const { table, truncated, page } = await dataset
    .read(seat, { filters, locale, limit: MAX_EXPORT_ROWS[format] })
    .catch(refused);
  if (truncated || table.rows.length > MAX_EXPORT_ROWS[format]) throw tooLarge();
  const body = await writeExportFile(deps.renderer, {
    table,
    format,
    locale,
    projectName,
    companyName,
    personName: person,
    generatedOn: dubaiDateOf(deps.clock.now()),
    createdAt: job.createdAt,
    correlationId: job.id,
    signal,
    page,
  });
  if (body.length > (deps.maxBytes ?? MAX_EXPORT_BYTES)) throw tooLarge();
  const objectKey = exportKeyFor(job);
  await deps.storage.put({ key: objectKey, contentType: CONTENT_TYPES[format], body, signal });
  return {
    objectKey,
    sha256: createHash('sha256').update(body).digest('hex'),
    sizeBytes: body.length,
    rowCount: table.rows.length,
    rightsSha256: rightsOf(seat.principal, seat.scope.participantId),
  };
}

const payloadOf = (event: ConsumedEvent) => documentExportRequestedV1.payload.parse(event.payload);

export function exportConsumer(deps: ExportConsumerDependencies): OutsideEffectConsumerDefinition {
  return defineOutsideEffectConsumer<Job, Made>({
    name: DOCUMENT_EXPORT_CONSUMER,
    module: 'exports',
    subscribes: [documentExportRequestedV1.type],
    projectBound: [documentExportRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.export' },
    // One at a time: the largest spreadsheet takes about 450 MB (README, "Limits").
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(documentExportJobs),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).job_id,
    prepare: async ({ tx, jobId }) => {
      const [job] = await tx
        .select()
        .from(documentExportJobs)
        .where(eq(documentExportJobs.id, jobId));
      if (job === undefined) throw new EffectFailure('SOURCE_GONE', { retryable: false });
      return job;
    },
    effect: ({ input, signal }) => make(deps, input, signal),
    record: async ({ tx, jobId, result }) => {
      const expiresAt = new Date(deps.clock.now().getTime() + EXPORT_LIFETIME_DAYS * DAY_MS);
      await tx
        .update(documentExportJobs)
        .set({ ...result, expiresAt })
        .where(eq(documentExportJobs.id, jobId));
      await deps.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        action: 'export.generated',
        recordType: 'document_export',
        recordId: jobId,
        after: { sha256: result.sha256, rowCount: result.rowCount },
      });
    },
  });
}
