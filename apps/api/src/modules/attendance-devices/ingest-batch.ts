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
  NewRejectedScan,
} from './attendance-device.repository.js';
import type { DeviceStatus } from '../../platform/database/schema/index.js';
import type { IngestAuditTrail, RejectionReason } from './ingest-audit.js';
import { MAX_REJECTED_SCANS_PER_DEVICE } from './ingest-limits.js';
import { payloadHash } from './ingest-signature.js';
import {
  type IngestBatch,
  type IngestEvent,
  type IngestResponse,
  type IngestResult,
  type RejectionCode,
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
  /** Rejected scans of this batch dropped because the device is at its bound. */
  readonly rejectedNotKept: number;
}

interface RowContext {
  readonly deviceTime: Date;
  readonly receivedAt: Date;
  readonly skewSeconds: number;
  readonly clockSkewed: boolean;
  readonly timeAfterSend: boolean;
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
    skewFlagged: context.clockSkewed,
    timeAfterSend: context.timeAfterSend,
    quarantined: context.quarantined,
    employerInactive: !record.ownerActive,
  };
}

type Refusal = NonNullable<ReturnType<StateCheck>>;

/** Why a device in this state may not post on this route, or null when it may. */
export type StateCheck = (
  status: DeviceStatus,
) => { readonly reason: RejectionReason; readonly error: Error } | null;

export type ApplyResult =
  AppliedBatch | { readonly refusal: Refusal; readonly status: DeviceStatus };

function flagsOf(clockSkewed: boolean, timeAfterSend: boolean): IngestResult['flags'] {
  return [
    ...(clockSkewed ? (['CLOCK_SKEW'] as const) : []),
    ...(timeAfterSend ? (['TIME_AFTER_SEND'] as const) : []),
  ];
}

function rejected(deviceSeq: number, code: RejectionCode): IngestResult {
  return { deviceSeq, status: 'rejected', code, flags: [] };
}

function rejectedRow(
  record: AuthRecord,
  event: IngestEvent,
  hash: Buffer,
  code: RejectionCode,
  receivedAt: Date,
): NewRejectedScan {
  return {
    tenantId: record.tenantId,
    projectId: record.projectId,
    deviceId: record.deviceId,
    deviceSeq: event.deviceSeq,
    payloadHash: hash,
    rejectionCode: code,
    workerRef: event.workerRef,
    deviceTimeAsSent: event.deviceTime,
    direction: event.direction,
    verificationMethod: event.verificationMethod,
    listState: event.listState ?? null,
    receivedAt,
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
   * one after the other and `last_seq` is read and moved by one writer at a time. The state check
   * is repeated on the locked row: a revoke or suspend that committed since the first read refuses
   * the batch. A batch is never refused for its age or its clock: a skewed event is stored and
   * flagged. A reused sequence number with different content, or a device time that cannot be
   * stored, is a per-event `rejected`, kept apart from the inbox; the rest of the batch applies.
   */
  async apply(
    tx: TenantTransaction,
    record: AuthRecord,
    secret: Buffer,
    route: IngestRoute,
    body: unknown,
    receivedAt: Date,
    stateCheck: StateCheck,
  ): Promise<ApplyResult> {
    const batch = this.parseBatch(record.deviceId, body);
    const device = await this.repository.lockDeviceForApply(tx, record.deviceId);
    if (device === null) {
      throw new DeviceAuthenticationError('unknown_device');
    }
    const refusal = stateCheck(device.status);
    if (refusal !== null) {
      return { refusal, status: device.status };
    }
    const limit = this.config.skewLimitSeconds;
    const sentAt = new Date(batch.sentAtDeviceTime);
    const clockSkewed = assessSkew(sentAt, receivedAt, limit).flagged;
    const refused: NewRejectedScan[] = [];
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
            : rejected(event.deviceSeq, 'SEQUENCE_REUSED'),
        );
        if (!same) {
          refused.push(rejectedRow(record, event, hash, 'SEQUENCE_REUSED', receivedAt));
        }
        continue;
      }
      const deviceTime = parseDeviceTime(event.deviceTime);
      if (deviceTime === null) {
        refusedTimes.push(event.deviceSeq);
        results.set(event.deviceSeq, rejected(event.deviceSeq, 'DEVICE_TIME_UNREPRESENTABLE'));
        refused.push(rejectedRow(record, event, hash, 'DEVICE_TIME_UNREPRESENTABLE', receivedAt));
        continue;
      }
      // Kept as evidence only: a late upload from a correct clock is not skew (ADR-0010 A4).
      const { skewSeconds } = assessSkew(deviceTime, receivedAt, limit);
      const timeAfterSend = deviceTime.getTime() > sentAt.getTime();
      await this.repository.insertIngestEvent(
        tx,
        toRow(record, batch, event, hash, {
          deviceTime,
          receivedAt,
          skewSeconds,
          clockSkewed,
          timeAfterSend,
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
        flags: flagsOf(clockSkewed, timeAfterSend),
      });
    }
    const rejectedNotKept = await this.keepRejected(tx, record.deviceId, refused);
    // Only new swipes show that the gate is heard: a signed batch has no age limit, so one sent
    // again says nothing about the gate.
    if (accepted > 0) {
      await this.repository.noteBatch(tx, record.deviceId, { lastSeq: highestSeq, receivedAt });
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
        // A swipe refused for its time is not in the inbox: its number is missing there (runbook).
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
      rejectedNotKept,
    };
  }

  /**
   * A rejected scan is pay evidence: one row per distinct payload, up to a bound per device. The
   * device row lock makes the count exact. Returns how many new ones found no room.
   */
  private async keepRejected(
    tx: TenantTransaction,
    deviceId: string,
    scans: readonly NewRejectedScan[],
  ): Promise<number> {
    if (scans.length === 0) {
      return 0;
    }
    let room = MAX_REJECTED_SCANS_PER_DEVICE - (await this.repository.countRejected(tx, deviceId));
    let notKept = 0;
    for (const scan of scans) {
      if (room > 0) {
        room -= (await this.repository.insertRejected(tx, scan)) ? 1 : 0;
      } else if (!(await this.repository.hasRejected(tx, scan))) {
        notKept += 1;
      }
    }
    if (notKept > 0) {
      this.logger.warn(
        { deviceId, notKept },
        'rejected attendance scans not kept: the device is at its bound',
      );
    }
    return notKept;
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
