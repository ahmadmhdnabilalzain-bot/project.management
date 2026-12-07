import { canonicalizeJson } from '@pm/contracts';
import { timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';
import type { PinoLogger } from 'nestjs-pino';
import type { AttendanceConfig } from '../../config/attendance-config.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { SecretSealer } from '../../platform/crypto/secret-sealer.js';
import type { Database } from '../../platform/database/database.js';
import { HMAC_CREDENTIAL_CLASSES } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import {
  AttendanceDeviceError,
  DEVICE_ERROR_REASONS,
  DeviceAuthenticationError,
  DeviceInactiveError,
  DeviceRevokedError,
  IngestRateLimitedError,
} from './attendance-device.errors.js';
import type {
  AttendanceDeviceRepository,
  AuthRecord,
  NewIngestEvent,
} from './attendance-device.repository.js';
import { credentialAad, parseDeviceKeyId } from './device-credential.js';
import {
  type HeaderValue,
  computeSignature,
  parseSignatureHeaders,
  payloadHash,
  signaturesMatch,
  signingString,
} from './ingest-signature.js';
import { StrictJsonError, parseStrictJson } from './strict-json.js';
import {
  type IngestBatch,
  type IngestEvent,
  type IngestResponse,
  type IngestResult,
  assessSkew,
  ingestBatchSchema,
} from './ingest.schema.js';
import type { FixedWindowRateLimiter } from './replay-guards.js';

/** Why a request was turned away. Written to the audit log and the server log, never to the device. */
export const INGEST_REJECTION_REASONS = {
  badSignature: 'bad_signature',
  deviceNotActive: 'device_not_active',
  deviceRevoked: 'device_revoked',
  rateLimited: 'rate_limited',
  sequenceReused: 'sequence_reused',
} as const;

type RejectionReason = (typeof INGEST_REJECTION_REASONS)[keyof typeof INGEST_REJECTION_REASONS];

/** `ingest` takes a device in good standing; `quarantine` takes only a revoked device's buffered events. */
export type IngestRoute = 'ingest' | 'quarantine';

export interface IngestRequest {
  readonly route: IngestRoute;
  readonly headers: Readonly<Record<string, HeaderValue>>;
  /** The body exactly as received. It is parsed once, here, with `parseStrictJson`. */
  readonly rawBody: Uint8Array;
  /** The caller's network address. Only keys the pre-authentication limiters; never stored or logged. */
  readonly sourceAddress: string;
}

/** What the transaction decided. A rejection is thrown only after its audit row is committed. */
type Outcome =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'accepted'; readonly response: IngestResponse }
  | { readonly kind: 'rejected'; readonly error: Error };

export interface IngestGuards {
  /** Coarse limit per source address (IPv6 grouped by /64), before any database work. */
  readonly perAddress: FixedWindowRateLimiter;
  /** Limit per (source address, claimed device id), before any database work. */
  readonly beforeAuth: FixedWindowRateLimiter;
  /** The configured per-device limit, applied once the signature has proven the device. */
  readonly perDevice: FixedWindowRateLimiter;
  /** Caps rejected-ingest audit events per device so a noisy device cannot flood the chain. */
  readonly auditThrottle: FixedWindowRateLimiter;
}

/** Expands `::` to the full eight groups, so one address has one spelling. Null when malformed. */
function expandIpv6(address: string): string[] | null {
  const parts = address.split('::');
  if (parts.length > 2) {
    return null;
  }
  const first = parts[0] ? parts[0].split(':') : [];
  if (parts.length === 1) {
    return first.length === 8 ? first : null;
  }
  const last = parts[1] ? parts[1].split(':') : [];
  const missing = 8 - first.length - last.length;
  return missing < 1 ? null : [...first, ...Array.from({ length: missing }, () => '0'), ...last];
}

/** A fixed stand-in secret: lets an unknown device cost the same MAC work as a known one. */
const UNKNOWN_DEVICE_SECRET = Buffer.alloc(32, 0x5a);

/** Groups an IPv6 address by its /64 so a client cannot dodge a limit by rotating the host part. */
export function addressBucket(rawAddress: string): string {
  const address = rawAddress.split('%')[0]?.toLowerCase() ?? rawAddress;
  if (!isIPv6(address) || address.includes('.')) {
    return address;
  }
  const groups = expandIpv6(address);
  if (groups === null) {
    return address;
  }
  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}

interface RowContext {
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
    deviceTime: new Date(event.deviceTime),
    receivedAt: context.receivedAt,
    direction: event.direction,
    verificationMethod: event.verificationMethod,
    skewSeconds: context.skewSeconds,
    skewFlagged: context.flagged,
    quarantined: context.quarantined,
  };
}

/**
 * Signed attendance ingest (ADR-0010 HMAC tier, L-053, design 06 section 4). Never a user session:
 * the device proves possession of its secret. The key id names the tenant (`pmd1.<tenant>.<project>.<device>`,
 * tenant, project and device UUIDs, each validated before use); that claim only chooses which scope
 * `Database.withScope` opens, and the lookups then run under RLS as normal. The signature, not the claim, authenticates.
 */
export class AttendanceIngestService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: AttendanceDeviceRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly sealer: SecretSealer,
    private readonly clock: Clock,
    private readonly config: Pick<AttendanceConfig, 'skewLimitSeconds' | 'maxEventsPerBatch'>,
    private readonly guards: IngestGuards,
    private readonly logger: Pick<PinoLogger, 'info' | 'warn' | 'error'>,
  ) {}

  async ingest(request: IngestRequest): Promise<IngestResponse> {
    const headers = parseSignatureHeaders(request.headers);
    const keyId = headers === null ? null : parseDeviceKeyId(headers.keyId);
    if (headers === null || keyId === null) {
      throw new DeviceAuthenticationError('headers');
    }
    this.limitBeforeAuth(request.sourceAddress, keyId.deviceId);
    // One parse of the bytes: the value that is canonicalised, signed, validated and applied.
    let body: unknown;
    try {
      body = parseStrictJson(request.rawBody);
    } catch (error) {
      if (error instanceof StrictJsonError) {
        throw new DeviceAuthenticationError('body');
      }
      throw error;
    }
    const receivedAt = this.clock.now();

    const outcome = await this.database.withScope(
      { tenantId: keyId.tenantId, projectId: keyId.projectId },
      async (tx): Promise<Outcome> => {
        const record = await this.repository.findAuthRecord(tx, keyId.deviceId);
        const signing = signingString({
          keyId: headers.keyId,
          timestamp: headers.timestamp,
          nonce: headers.nonce,
          body,
        });
        if (
          record?.tenantId !== keyId.tenantId ||
          !HMAC_CREDENTIAL_CLASSES.includes(record.credentialClass)
        ) {
          // No oracle: an unknown tenant, an unknown device and a device that cannot ingest cost the
          // same MAC computation and answer the same 401 as a bad signature.
          signaturesMatch(computeSignature(UNKNOWN_DEVICE_SECRET, signing), headers.signature);
          return { kind: 'unknown' };
        }
        const secret = this.openSecret(record);
        try {
          const expected = computeSignature(secret, signing);
          if (!signaturesMatch(expected, headers.signature)) {
            return await this.reject(
              tx,
              record,
              INGEST_REJECTION_REASONS.badSignature,
              new DeviceAuthenticationError(INGEST_REJECTION_REASONS.badSignature),
            );
          }
          const refusal = this.stateRefusal(request.route, record);
          if (refusal !== null) {
            return await this.reject(tx, record, refusal.reason, refusal.error);
          }
          const decision = this.guards.perDevice.hit(record.deviceId);
          if (!decision.allowed) {
            return await this.reject(
              tx,
              record,
              INGEST_REJECTION_REASONS.rateLimited,
              new IngestRateLimitedError(decision.retryAfterSeconds),
            );
          }
          return {
            kind: 'accepted',
            response: await this.apply(tx, record, secret, request.route, body, receivedAt),
          };
        } finally {
          secret.fill(0);
        }
      },
    );

    if (outcome.kind === 'unknown') {
      throw new DeviceAuthenticationError('unknown_device');
    }
    if (outcome.kind === 'rejected') {
      throw outcome.error;
    }
    return outcome.response;
  }

  private limitBeforeAuth(sourceAddress: string, deviceId: string): void {
    const bucket = addressBucket(sourceAddress);
    // Two buckets: a flood from one address reaches no further than its own limits and never spends
    // the budget the same device draws from on another address, and rotating device ids does not
    // escape the per-address cap.
    for (const decision of [
      this.guards.perAddress.hit(bucket),
      this.guards.beforeAuth.hit(`${bucket}|${deviceId}`),
    ]) {
      if (!decision.allowed) {
        throw new IngestRateLimitedError(decision.retryAfterSeconds);
      }
    }
  }

  /** The refusal for a device that may not use this route, or null when it may. */
  private stateRefusal(
    route: IngestRoute,
    record: AuthRecord,
  ): { readonly reason: RejectionReason; readonly error: Error } | null {
    const notActive = {
      reason: INGEST_REJECTION_REASONS.deviceNotActive,
      error: new DeviceInactiveError(record.status),
    };
    if (route === 'quarantine') {
      return record.status === 'revoked' ? null : notActive;
    }
    if (record.status === 'active') {
      return null;
    }
    return record.status === 'revoked'
      ? { reason: INGEST_REJECTION_REASONS.deviceRevoked, error: new DeviceRevokedError() }
      : notActive;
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

  /**
   * Applies a signature-valid batch. The device row is locked first, so batches of one device apply
   * one after the other and `last_seq` is read and moved by one writer at a time. A batch is never
   * refused for its age or its clock: a skewed event is stored and flagged. A reused sequence
   * number with different content is a per-event `rejected`; the rest of the batch applies.
   */
  private async apply(
    tx: TenantTransaction,
    record: AuthRecord,
    secret: Buffer,
    route: IngestRoute,
    body: unknown,
    receivedAt: Date,
  ): Promise<IngestResponse> {
    const batch = this.parseBatch(body);
    const device = await this.repository.lockDeviceForApply(tx, record.deviceId);
    if (device === null) {
      throw new DeviceAuthenticationError('unknown_device');
    }
    const limit = this.config.skewLimitSeconds;
    const batchSkew = assessSkew(new Date(batch.sentAtDeviceTime), receivedAt, limit);
    const results = new Map<number, IngestResult>();
    let highestSeq = device.lastSeq;
    let reused = 0;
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
      const skew = assessSkew(new Date(event.deviceTime), receivedAt, limit);
      const flagged = skew.flagged || batchSkew.flagged;
      await this.repository.insertIngestEvent(
        tx,
        toRow(record, batch, event, hash, {
          receivedAt,
          skewSeconds: skew.skewSeconds,
          flagged,
          quarantined: route === 'quarantine',
        }),
      );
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
      await this.auditSequenceReuse(tx, record, reused);
    }
    this.logger.info(
      { deviceId: record.deviceId, events: batch.events.length, reused, route },
      'attendance events ingested',
    );
    return {
      receivedAt: receivedAt.toISOString(),
      results: batch.events.flatMap((event) => results.get(event.deviceSeq) ?? []),
    };
  }

  /** Signed but malformed (or carrying a field we never accept) is a 400 the device can fix. */
  private parseBatch(body: unknown): IngestBatch {
    const parsed = ingestBatchSchema.safeParse(body);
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

  private async auditSequenceReuse(
    tx: TenantTransaction,
    record: AuthRecord,
    count: number,
  ): Promise<void> {
    if (!this.guards.auditThrottle.hit(record.deviceId).allowed) {
      return;
    }
    await this.audit.record(tx, {
      actorType: 'api_key',
      actorId: record.deviceId,
      deviceId: record.deviceId,
      action: 'attendance_ingest.sequence_reused',
      recordType: 'attendance_device',
      recordId: record.deviceId,
      after: { reason: INGEST_REJECTION_REASONS.sequenceReused, events: count },
    });
  }

  /** Audits a rejection for a known device (throttled), and hands back the error to throw later. */
  private async reject(
    tx: TenantTransaction,
    record: AuthRecord,
    reason: RejectionReason,
    error: Error,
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
    return { kind: 'rejected', error };
  }
}
