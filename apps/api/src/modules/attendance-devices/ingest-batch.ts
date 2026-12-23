import { canonicalizeJson } from '@pm/contracts';
import { timingSafeEqual } from 'node:crypto';
import type { PinoLogger } from 'nestjs-pino';
import type { AttendanceConfig } from '../../config/attendance-config.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  AttendanceDeviceError,
  DEVICE_ERROR_REASONS,
  DeviceAuthenticationError,
} from './attendance-device.errors.js';
import type {
  AttendanceDeviceRepository,
  AuthRecord,
  NewIngestEvent,
} from './attendance-device.repository.js';
import type { IngestAuditTrail } from './ingest-audit.js';
import { payloadHash } from './ingest-signature.js';
import {
  type IngestBatch,
  type IngestEvent,
  type IngestResponse,
  type IngestResult,
  assessSkew,
  ingestBatchSchema,
  parseDeviceTime,
} from './ingest.schema.js';

/** `ingest` takes a device in good standing; `quarantine` takes only a revoked device's buffered events. */
export type IngestRoute = 'ingest' | 'quarantine';

export interface AppliedBatch {
  readonly response: IngestResponse;
  /** Events stored in this batch that no company may read. */
  readonly withoutGrant: number;
}

interface RowContext {
  readonly deviceTime: Date;
  readonly receivedAt: Date;
  readonly skewSeconds: number;
  readonly flagged: boolean;
  readonly quarantined: boolean;
}

function toRow(
  record: AuthRecord,
  batch: IngestBatch,
  event: IngestEvent,
  hash: Buffer,
  context: RowContext,
): NewIngestEvent {
  return {
    tenantId: record.tenantId,
    projectId: record.projectId,
    deviceId: record.deviceId,
    deviceSeq: event.deviceSeq,
    batchId: batch.batchId,
    payloadHash: hash,
    listState: event.listState ?? null,
    workerRef: event.workerRef,
    deviceTime: context.deviceTime,
    receivedAt: context.receivedAt,
    direction: event.direction,
    verificationMethod: event.verificationMethod,
    skewSeconds: context.skewSeconds,
    skewFlagged: context.flagged,
    quarantined: context.quarantined,
    employerInactive: !record.ownerActive,
  };
}

/**
 * Turns one authenticated, parsed batch into inbox rows, their attendance events and one result
 * per event.
 */
export class IngestBatchApplier {
  constructor(
    private readonly repository: AttendanceDeviceRepository,
    private readonly config: Pick<AttendanceConfig, 'skewLimitSeconds' | 'maxEventsPerBatch'>,
    private readonly trail: IngestAuditTrail,
    private readonly logger: Pick<PinoLogger, 'info' | 'warn'>,
  ) {}

  /**
   * Applies a signature-valid batch. The device row is locked first, so batches of one device apply
   * one after the other and `last_seq` is read and moved by one writer at a time. A batch is never
   * refused for its age or its clock: a skewed event is stored and flagged. A reused sequence
   * number with different content, or a device time that cannot be stored, is a per-event
   * `rejected`; the rest of the batch applies.
   */
  async apply(
    tx: TenantTransaction,
    record: AuthRecord,
    secret: Buffer,
    route: IngestRoute,
    body: unknown,
    receivedAt: Date,
  ): Promise<AppliedBatch> {
    const batch = this.parseBatch(record.deviceId, body);
    const device = await this.repository.lockDeviceForApply(tx, record.deviceId);
    if (device === null) {
      throw new DeviceAuthenticationError('unknown_device');
    }
    const limit = this.config.skewLimitSeconds;
    const batchSkew = assessSkew(new Date(batch.sentAtDeviceTime), receivedAt, limit);
    const results = new Map<number, IngestResult>();
    let highestSeq = device.lastSeq;
    let reused = 0;
    let accepted = 0;
    let withoutGrant = 0;
    const refusedTimes: number[] = [];
    const inOrder = [...batch.events].sort((a, b) => a.deviceSeq - b.deviceSeq);
    for (const event of inOrder) {
      const hash = payloadHash(secret, canonicalizeJson(event));
      const stored = await this.repository.findStoredPayloadHash(
        tx,
        record.deviceId,
        event.deviceSeq,
      );
      if (stored !== null) {
        const same = stored.length === hash.length && timingSafeEqual(stored, hash);
        reused += same ? 0 : 1;
        results.set(
          event.deviceSeq,
          same
            ? { deviceSeq: event.deviceSeq, status: 'duplicate', flags: [] }
            : {
                deviceSeq: event.deviceSeq,
                status: 'rejected',
                code: 'SEQUENCE_REUSED',
                flags: [],
              },
        );
        continue;
      }
      const deviceTime = parseDeviceTime(event.deviceTime);
      if (deviceTime === null) {
        refusedTimes.push(event.deviceSeq);
        results.set(event.deviceSeq, {
          deviceSeq: event.deviceSeq,
          status: 'rejected',
          code: 'DEVICE_TIME_UNREPRESENTABLE',
          flags: [],
        });
        continue;
      }
      const skew = assessSkew(deviceTime, receivedAt, limit);
      const flagged = skew.flagged || batchSkew.flagged;
      await this.repository.insertIngestEvent(
        tx,
        toRow(record, batch, event, hash, {
          deviceTime,
          receivedAt,
          skewSeconds: skew.skewSeconds,
          flagged,
          quarantined: route === 'quarantine',
        }),
      );
      const granted = await this.repository.recordEvent(tx, record.deviceId, event.deviceSeq);
      withoutGrant += granted ? 0 : 1;
      accepted += 1;
      highestSeq = Math.max(highestSeq, event.deviceSeq);
      results.set(event.deviceSeq, {
        deviceSeq: event.deviceSeq,
        status: 'accepted',
        flags: flagged ? ['CLOCK_SKEW'] : [],
      });
    }
    if (highestSeq > device.lastSeq) {
      await this.repository.setLastSeq(tx, record.deviceId, highestSeq);
    }
    if (reused > 0) {
      await this.trail.sequenceReused(tx, record, reused);
    }
    if (!record.ownerActive && accepted > 0) {
      await this.trail.employerInactive(tx, record, accepted);
    }
    this.logger.info(
      {
        deviceId: record.deviceId,
        events: batch.events.length,
        reused,
        withoutGrant,
        // A swipe refused for its time leaves no row: this is the trace of it (see the runbook).
        refusedForTime: refusedTimes.length,
        firstRefusedSeq: refusedTimes[0],
        route,
      },
      'attendance events ingested',
    );
    return {
      response: {
        receivedAt: receivedAt.toISOString(),
        results: batch.events.flatMap((event) => results.get(event.deviceSeq) ?? []),
      },
      withoutGrant,
    };
  }

  /** Signed but malformed (or carrying a field we never accept) is a 400 the device can fix. */
  private parseBatch(deviceId: string, body: unknown): IngestBatch {
    const parsed = ingestBatchSchema.safeParse(body);
    if (!parsed.success || parsed.data.events.length > this.config.maxEventsPerBatch) {
      this.logger.warn({ deviceId, reason: 'batch_invalid' }, 'signed attendance batch refused');
    }
    if (!parsed.success) {
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.batchInvalid,
        'The batch does not match the ingest schema.',
        { cause: parsed.error },
      );
    }
    if (parsed.data.events.length > this.config.maxEventsPerBatch) {
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.batchInvalid,
        `A batch holds at most ${String(this.config.maxEventsPerBatch)} events.`,
      );
    }
    return parsed.data;
  }
}
