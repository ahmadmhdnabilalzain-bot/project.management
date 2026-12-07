import type { PinoLogger } from 'nestjs-pino';
import type { AttendanceConfig } from '../../config/attendance-config.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { SecretSealer } from '../../platform/crypto/secret-sealer.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import {
  AttendanceDeviceError,
  DEVICE_ERROR_REASONS,
  DeviceAuthenticationError,
  DeviceInactiveError,
  IngestRateLimitedError,
} from './attendance-device.errors.js';
import type { AttendanceDeviceRepository, AuthRecord } from './attendance-device.repository.js';
import { credentialAad, parseDeviceKeyId } from './device-credential.js';
import {
  type HeaderValue,
  computeSignature,
  parseSignatureHeaders,
  signaturesMatch,
  signingString,
  withinWindow,
} from './ingest-signature.js';
import {
  type IngestBatch,
  type IngestResponse,
  assessSkew,
  ingestBatchSchema,
} from './ingest.schema.js';
import type { FixedWindowRateLimiter, NonceCache } from './replay-guards.js';

/** Why a request was turned away. Written to the audit log and the server log, never to the device. */
export const INGEST_REJECTION_REASONS = {
  badSignature: 'bad_signature',
  replayedNonce: 'replayed_nonce',
  deviceNotActive: 'device_not_active',
  rateLimited: 'rate_limited',
} as const;

type RejectionReason = (typeof INGEST_REJECTION_REASONS)[keyof typeof INGEST_REJECTION_REASONS];

export interface IngestRequest {
  readonly headers: Readonly<Record<string, HeaderValue>>;
  /** The parsed JSON body, exactly as sent: the signature covers its canonical form. */
  readonly body: unknown;
  /** The caller's network address. Only keys the pre-authentication limiter; never stored or logged. */
  readonly sourceAddress: string;
}

/** One rejection decided inside the transaction. Thrown only after the audit row is committed. */
type Outcome =
  | { readonly kind: 'accepted'; readonly response: IngestResponse }
  | { readonly kind: 'rejected'; readonly reason: RejectionReason; readonly error: Error };

export interface IngestGuards {
  /** Coarse limit per (source address, claimed key id), applied before any database work. */
  readonly beforeAuth: FixedWindowRateLimiter;
  /** The configured per-device limit, applied once the signature has proven the device. */
  readonly perDevice: FixedWindowRateLimiter;
  /** Caps rejected-ingest audit events per device so a noisy device cannot flood the chain. */
  readonly auditThrottle: FixedWindowRateLimiter;
  readonly nonces: NonceCache;
}

/**
 * Signed attendance ingest (ADR-0010 HMAC tier, L-053). Never a user session: the device proves
 * possession of its secret, and the tenant in the key id only chooses which RLS scope to open
 * (the signature, not the claim, is what authenticates).
 */
export class AttendanceIngestService {
  constructor(
    private readonly database: Pick<Database, 'withTenant'>,
    private readonly repository: AttendanceDeviceRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly sealer: SecretSealer,
    private readonly clock: Clock,
    private readonly config: Pick<
      AttendanceConfig,
      'signatureWindowSeconds' | 'skewLimitSeconds' | 'maxEventsPerBatch'
    >,
    private readonly guards: IngestGuards,
    private readonly logger: Pick<PinoLogger, 'info' | 'warn' | 'error'>,
  ) {}

  async ingest(request: IngestRequest): Promise<IngestResponse> {
    const headers = parseSignatureHeaders(request.headers);
    if (headers === null) {
      throw new DeviceAuthenticationError('headers');
    }
    const keyId = parseDeviceKeyId(headers.keyId);
    if (keyId === null) {
      throw new DeviceAuthenticationError('key_id');
    }
    const receivedAt = this.receiveTime();
    if (
      !withinWindow(headers.timestamp, receivedAt.getTime(), this.config.signatureWindowSeconds)
    ) {
      throw new DeviceAuthenticationError('timestamp');
    }
    // Keyed on the source as well: a stranger who knows a key id can only use up their own bucket,
    // never the one the real device (on another address) draws from.
    const early = this.guards.beforeAuth.hit(`${request.sourceAddress}|${keyId.deviceId}`);
    if (!early.allowed) {
      throw new IngestRateLimitedError(early.retryAfterSeconds);
    }

    const outcome = await this.database.withTenant(keyId.tenantId, async (tx) => {
      const record = await this.repository.findAuthRecord(tx, keyId.deviceId);
      if (record?.tenantId !== keyId.tenantId) {
        // Unknown or hidden device: nothing to attribute an audit event to.
        return { kind: 'unknown' } as const;
      }
      const signing = signingString({
        keyId: headers.keyId,
        timestamp: headers.timestamp,
        nonce: headers.nonce,
        body: request.body,
      });
      const expected = computeSignature(this.openSecret(record), signing);
      if (!signaturesMatch(expected, headers.signature)) {
        return this.reject(
          tx,
          record,
          INGEST_REJECTION_REASONS.badSignature,
          () => new DeviceAuthenticationError(INGEST_REJECTION_REASONS.badSignature),
        );
      }
      // Only a request with a valid signature may use up a nonce: a stranger cannot burn them.
      if (!this.guards.nonces.checkAndRemember(record.deviceId, headers.nonce)) {
        return this.reject(
          tx,
          record,
          INGEST_REJECTION_REASONS.replayedNonce,
          () => new DeviceAuthenticationError(INGEST_REJECTION_REASONS.replayedNonce),
        );
      }
      if (record.status !== 'active') {
        return this.reject(
          tx,
          record,
          INGEST_REJECTION_REASONS.deviceNotActive,
          () => new DeviceInactiveError(record.status),
        );
      }
      const decision = this.guards.perDevice.hit(record.deviceId);
      if (!decision.allowed) {
        return this.reject(
          tx,
          record,
          INGEST_REJECTION_REASONS.rateLimited,
          () => new IngestRateLimitedError(decision.retryAfterSeconds),
        );
      }
      return {
        kind: 'accepted',
        response: await this.store(tx, record, request.body, receivedAt),
      } as const;
    });

    if (outcome.kind === 'unknown') {
      throw new DeviceAuthenticationError('unknown_device');
    }
    if (outcome.kind === 'rejected') {
      throw outcome.error;
    }
    return outcome.response;
  }

  /** Opens the sealed secret. An unreadable one is a server fault (wrong key), not the device's. */
  private openSecret(record: AuthRecord): Buffer {
    try {
      return this.sealer.open(
        { keyId: record.sealingKeyId, bytes: record.sealedSecret },
        credentialAad(record.tenantId, record.projectId, record.deviceId, record.credentialId),
      );
    } catch (error) {
      this.logger.error(
        { deviceId: record.deviceId, err: error },
        'device secret cannot be opened',
      );
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.sealingUnavailable,
        'Device secrets cannot be read right now.',
        { cause: error },
      );
    }
  }

  private async store(
    tx: TenantTransaction,
    record: AuthRecord,
    body: unknown,
    receivedAt: Date,
  ): Promise<IngestResponse> {
    const parsed = ingestBatchSchema.safeParse(body);
    if (!parsed.success) {
      // Signed but malformed (or carrying a field we never accept): a 400 the device can fix.
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.batchInvalid,
        'The batch does not match the ingest schema.',
        { cause: parsed.error },
      );
    }
    const batch: IngestBatch = parsed.data;
    if (batch.events.length > this.config.maxEventsPerBatch) {
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.batchInvalid,
        `A batch holds at most ${String(this.config.maxEventsPerBatch)} events.`,
      );
    }
    const results: IngestResponse['results'] = [];
    for (const event of batch.events) {
      const deviceTime = new Date(event.deviceTime);
      const skew = assessSkew(deviceTime, receivedAt, this.config.skewLimitSeconds);
      const inserted = await this.repository.insertIngestEvent(tx, {
        tenantId: record.tenantId,
        projectId: record.projectId,
        deviceId: record.deviceId,
        deviceSeq: event.seq,
        workerRef: event.workerRef,
        deviceTime,
        receivedAt,
        direction: event.direction,
        verificationMethod: event.verificationMethod,
        skewSeconds: skew.skewSeconds,
        skewFlagged: skew.flagged,
      });
      results.push({
        seq: event.seq,
        status: inserted ? 'accepted' : 'duplicate',
        flags: skew.flagged ? ['CLOCK_SKEW'] : [],
      });
    }
    this.logger.info(
      { deviceId: record.deviceId, events: results.length },
      'attendance events ingested',
    );
    return { receivedAt: receivedAt.toISOString(), results };
  }

  /** Audits a rejection for a known device (throttled), and hands back the error to throw later. */
  private async reject(
    tx: TenantTransaction,
    record: AuthRecord,
    reason: RejectionReason,
    makeError: () => Error,
  ): Promise<Outcome> {
    if (this.guards.auditThrottle.hit(record.deviceId).allowed) {
      await this.audit.record(tx, {
        actorType: 'api_key',
        actorId: record.deviceId,
        deviceId: record.deviceId,
        action: 'attendance_ingest.rejected',
        recordType: 'attendance_device',
        recordId: record.deviceId,
        after: { reason, deviceStatus: record.status },
      });
    }
    this.logger.warn({ deviceId: record.deviceId, reason }, 'attendance ingest rejected');
    return { kind: 'rejected', reason, error: makeError() };
  }

  /** Server receive time at whole milliseconds, the precision the column and the audit hash keep. */
  private receiveTime(): Date {
    return new Date(this.clock.now().getTime());
  }
}
