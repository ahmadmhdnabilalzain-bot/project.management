import { metrics } from '@opentelemetry/api';
import type { PinoLogger } from 'nestjs-pino';
import type { AttendanceConfig } from '../../config/attendance-config.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { SecretSealer } from '../../platform/crypto/secret-sealer.js';
import type { Database } from '../../platform/database/database.js';
import { HMAC_CREDENTIAL_CLASSES } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { securityEvent } from '../../platform/logging/security-event.js';
import { createCounter, type TypedCounter } from '../../platform/telemetry/metrics/instruments.js';
import {
  AttendanceDeviceError,
  DEVICE_ERROR_REASONS,
  DeviceAuthenticationError,
  DeviceInactiveError,
  DeviceRevokedError,
  IngestRateLimitedError,
} from './attendance-device.errors.js';
import type { AttendanceDeviceRepository, AuthRecord } from './attendance-device.repository.js';
import { type ParsedDeviceKeyId, parseDeviceKeyId } from './device-credential.js';
import {
  INGEST_REJECTION_REASONS,
  IngestAuditTrail,
  type RejectionReason,
} from './ingest-audit.js';
import {
  type HeaderValue,
  type SignatureHeaders,
  parseSignatureHeaders,
} from './ingest-signature.js';
import { FAILED_SIGNATURES_PER_MINUTE, HEARTBEATS_PER_MINUTE } from './ingest-limits.js';
import { openDeviceSecret } from './open-device-secret.js';
import { tryParse, verifyNothing, verifyRequest } from './ingest-verifier.js';
import { addressBucket } from './address-bucket.js';
import {
  type HeartbeatResponse,
  heardAt,
  heartbeatBodySchema,
  isFreshHeartbeat,
} from './device-heartbeat.js';
import { type AppliedBatch, IngestBatchApplier, type IngestRoute } from './ingest-batch.js';
import { INGEST_REJECTION_CODES, type IngestResponse, type IngestResult } from './ingest.schema.js';
import { type FirstClaim, FixedWindowRateLimiter, ReplayCache } from './replay-guards.js';

export { INGEST_REJECTION_REASONS, addressBucket, type IngestRoute };

export interface IngestRequest {
  readonly route: IngestRoute;
  readonly headers: Readonly<Record<string, HeaderValue>>;
  /** The body exactly as received. It is parsed at most once, with `parseStrictJson`. */
  readonly rawBody: Uint8Array;
  /** The caller's network address. Only keys the pre-authentication limiters; never stored or logged. */
  readonly sourceAddress: string;
}

/**
 * An answer as the replay memory keeps it: per event, the sequence number and the index of its
 * rejection code (0 when it was stored). Nine bytes an event, so a full cache stays small.
 */
interface RememberedAnswer {
  readonly seqs: Float64Array;
  readonly codes: Uint8Array;
}

/** A device whose signature has been verified and whose state allows the route. */
interface Proven {
  readonly record: AuthRecord;
  readonly secret: Buffer;
  /** Set only when verifying needed the parse: the body is never parsed twice. */
  readonly parsed: { readonly body: unknown } | undefined;
}

type Refused = { readonly kind: 'unknown' } | { readonly kind: 'rejected'; readonly error: Error };

/** What the transaction decided. A refusal is thrown only after its audit row is committed. */
type Outcome =
  | Refused
  | ({ readonly kind: 'accepted' } & AppliedBatch)
  | { readonly kind: 'replay'; readonly answer: Promise<RememberedAnswer> };

/** Carries the claim of a first-time request out of the transaction, to be ended after commit. */
interface Attempt {
  claim?: FirstClaim<RememberedAnswer>;
}

type BeatOutcome =
  | Refused
  | { readonly kind: 'beat'; readonly response: HeartbeatResponse }
  | { readonly kind: 'beat_again'; readonly answer: Promise<HeartbeatResponse> };

export interface IngestGuards {
  /** Coarse limit per source address (IPv6 grouped by /64), before any database work. */
  readonly perAddress: FixedWindowRateLimiter;
  /** Limit per (source address, claimed device id), before any database work. */
  readonly beforeAuth: FixedWindowRateLimiter;
  /** The configured per-device limit, applied once the signature has proven the device. */
  readonly perDevice: FixedWindowRateLimiter;
  /** Caps refused-ingest audit events per device and reason so a noisy device cannot flood the chain. */
  readonly auditThrottle: FixedWindowRateLimiter;
}

/** Failed signatures a minute after which an (address, device) no longer gets the parsing check. */
/** How long an exact replay is recognised (twice ADR-0010's 5-minute window), and how many at once. */
const REPLAY_TTL_MS = 600_000;
const REPLAY_MAX_ENTRIES = 20_000;

function remember({ results }: IngestResponse): RememberedAnswer {
  return {
    seqs: Float64Array.from(results, (result) => result.deviceSeq),
    codes: Uint8Array.from(results, ({ code }) =>
      code === undefined ? 0 : INGEST_REJECTION_CODES.indexOf(code) + 1,
    ),
  };
}

/** The idempotent answer to a replay: what was stored is now a duplicate, a rejection stays one. */
function replayedResults({ seqs, codes }: RememberedAnswer): IngestResult[] {
  return Array.from(seqs, (deviceSeq, index) => {
    const code = INGEST_REJECTION_CODES[(codes[index] ?? 0) - 1];
    return code === undefined
      ? { deviceSeq, status: 'duplicate', flags: [] }
      : { deviceSeq, status: 'rejected', code, flags: [] };
  });
}

/**
 * Signed attendance ingest (ADR-0010 HMAC tier, L-053, design 06 section 4). Never a user session:
 * the device proves possession of its secret. The key id names the tenant (`pmd1.<tenant>.<project>.<device>`,
 * tenant, project and device UUIDs, each validated before use); that claim only chooses which scope
 * `Database.withScope` opens, and the lookups then run under RLS as normal. The signature, not the claim, authenticates.
 *
 * Order per request: header shape, address limits, device record, signature, device state, replay,
 * device limit, parse, apply. An exact replay gets its first answer without spending the device's
 * budget; a re-signed retry is deduplicated by the inbox key (device, seq).
 */
export class AttendanceIngestService {
  private readonly trail: IngestAuditTrail;
  private readonly batches: IngestBatchApplier;
  private readonly failedSignatures: FixedWindowRateLimiter;
  private readonly replays: ReplayCache<RememberedAnswer>;
  private readonly heartbeatLimit: FixedWindowRateLimiter;
  private readonly heartbeats: ReplayCache<HeartbeatResponse>;

  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: AttendanceDeviceRepository,
    audit: Pick<AuditWriter, 'record'>,
    private readonly sealer: SecretSealer,
    private readonly clock: Clock,
    config: Pick<AttendanceConfig, 'skewLimitSeconds' | 'maxEventsPerBatch'>,
    private readonly guards: IngestGuards,
    private readonly logger: Pick<PinoLogger, 'info' | 'warn' | 'error'>,
    private readonly ungranted: TypedCounter<'pm.attendance.events.ungranted'> = createCounter(
      metrics.getMeter('pm.attendance'),
      'pm.attendance.events.ungranted',
    ),
    private readonly notKept: TypedCounter<'pm.attendance.rejected_scans.not_kept'> = createCounter(
      metrics.getMeter('pm.attendance'),
      'pm.attendance.rejected_scans.not_kept',
    ),
  ) {
    this.trail = new IngestAuditTrail(database, audit, clock, guards.auditThrottle, logger);
    this.batches = new IngestBatchApplier(repository, config, this.trail, logger);
    this.failedSignatures = new FixedWindowRateLimiter(clock, FAILED_SIGNATURES_PER_MINUTE);
    this.heartbeatLimit = new FixedWindowRateLimiter(clock, HEARTBEATS_PER_MINUTE);
    this.heartbeats = new ReplayCache(clock, REPLAY_TTL_MS, REPLAY_MAX_ENTRIES);
    this.replays = new ReplayCache(clock, REPLAY_TTL_MS, REPLAY_MAX_ENTRIES);
  }

  /** Writes the counts of audits the throttle held back. The module calls this on a timer. */
  reportSuppressedAudits(): Promise<void> {
    return this.trail.reportSuppressed();
  }

  /** A heartbeat of a device with an active credential. Refusals are those of `ingest`. */
  async heartbeat(request: Omit<IngestRequest, 'route'>): Promise<HeartbeatResponse> {
    const full: IngestRequest = { ...request, route: 'ingest' };
    const { headers, keyId, receivedAt } = this.open(full);
    const attempt: { claim?: FirstClaim<HeartbeatResponse> } = {};
    let outcome: BeatOutcome;
    try {
      outcome = await this.database.withScope(
        { tenantId: keyId.tenantId, projectId: keyId.projectId },
        (tx) =>
          this.withProvenDevice(tx, full, headers, keyId, (device) =>
            this.beat(tx, full, headers, device, receivedAt, attempt),
          ),
      );
    } catch (error) {
      attempt.claim?.release(error);
      throw error;
    }
    switch (outcome.kind) {
      case 'beat':
        attempt.claim?.settle(outcome.response);
        return outcome.response;
      case 'beat_again':
        return outcome.answer;
      case 'rejected':
        attempt.claim?.release(outcome.error);
        throw outcome.error;
      case 'unknown':
        throw new DeviceAuthenticationError('unknown_device');
    }
  }

  async ingest(request: IngestRequest): Promise<IngestResponse> {
    const { headers, keyId, receivedAt } = this.open(request);
    const attempt: Attempt = {};
    let outcome: Outcome;
    try {
      outcome = await this.database.withScope(
        { tenantId: keyId.tenantId, projectId: keyId.projectId },
        (tx) => this.authenticateAndApply(tx, request, headers, keyId, receivedAt, attempt),
      );
    } catch (error) {
      // A schema failure is a property of the signed bytes; anything else may pass on a retry.
      if (
        error instanceof AttendanceDeviceError &&
        error.reason === DEVICE_ERROR_REASONS.batchInvalid
      ) {
        // Without the cause: its parsed issues grow with the body, and the entry lives for minutes.
        attempt.claim?.keepRefusal(new AttendanceDeviceError(error.reason, error.message));
      } else {
        attempt.claim?.release(error);
      }
      throw error;
    }

    switch (outcome.kind) {
      case 'accepted':
        // Counted once the events are committed, without a company or a device.
        if (outcome.withoutGrant > 0) {
          this.ungranted.add(outcome.withoutGrant, {});
        }
        if (outcome.rejectedNotKept > 0) {
          this.notKept.add(outcome.rejectedNotKept, {});
        }
        attempt.claim?.settle(remember(outcome.response));
        return outcome.response;
      case 'replay':
        return {
          receivedAt: receivedAt.toISOString(),
          results: replayedResults(await outcome.answer),
        };
      case 'rejected':
        // Unreadable signed bytes stay unreadable; every other refusal here may pass on a retry.
        if (outcome.error instanceof DeviceAuthenticationError) {
          attempt.claim?.keepRefusal(outcome.error);
        } else {
          attempt.claim?.release(outcome.error);
        }
        throw outcome.error;
      case 'unknown':
        throw new DeviceAuthenticationError('unknown_device');
    }
  }

  /** Header shape and address limits, before any database work. */
  private open(request: IngestRequest): {
    readonly headers: SignatureHeaders;
    readonly keyId: ParsedDeviceKeyId;
    readonly receivedAt: Date;
  } {
    const headers = parseSignatureHeaders(request.headers);
    const keyId = headers === null ? null : parseDeviceKeyId(headers.keyId);
    if (headers === null || keyId === null) {
      throw new DeviceAuthenticationError('headers');
    }
    this.limitBeforeAuth(request.sourceAddress, keyId.deviceId);
    return { headers, keyId, receivedAt: this.clock.now() };
  }

  /** The device record, its signature and its state, then `use`. The secret never outlives it. */
  private async withProvenDevice<T>(
    tx: TenantTransaction,
    request: IngestRequest,
    headers: SignatureHeaders,
    keyId: ParsedDeviceKeyId,
    use: (device: Proven) => Promise<T>,
  ): Promise<T | Refused> {
    const record = await this.repository.findAuthRecord(tx, keyId.deviceId);
    const known = record?.tenantId === keyId.tenantId ? record : null;
    if (!known?.credential || !HMAC_CREDENTIAL_CLASSES.includes(known.credentialClass)) {
      // No oracle: an unknown tenant, an unknown device and a device that cannot ingest cost the
      // same MAC computation and answer the same 401 as a bad signature.
      verifyNothing(headers, request.rawBody);
      if (known !== null) {
        await this.trail.rejected(tx, known, INGEST_REJECTION_REASONS.noActiveCredential);
      }
      return { kind: 'unknown' };
    }
    const secret = openDeviceSecret(this.sealer, this.logger, known, known.credential);
    try {
      const attemptKey = `${addressBucket(request.sourceAddress)}|${known.deviceId}`;
      const verification = verifyRequest(headers, request.rawBody, secret, {
        limiter: this.failedSignatures,
        key: attemptKey,
      });
      if (!verification.ok) {
        const reason = INGEST_REJECTION_REASONS.badSignature;
        return await this.reject(
          tx,
          known,
          reason,
          new DeviceAuthenticationError(verification.failure === 'body' ? 'body' : reason),
        );
      }
      const refusal = this.stateRefusal(request.route, known);
      if (refusal !== null) {
        return await this.reject(tx, known, refusal.reason, refusal.error);
      }
      return await use({ record: known, secret, parsed: verification.parsed });
    } finally {
      secret.fill(0);
    }
  }

  private async beat(
    tx: TenantTransaction,
    request: IngestRequest,
    headers: SignatureHeaders,
    { record, parsed }: Proven,
    receivedAt: Date,
    attempt: { claim?: FirstClaim<HeartbeatResponse> },
  ): Promise<BeatOutcome> {
    // Both come before the budget: an old or repeated capture must not spend a gate's allowance.
    if (!isFreshHeartbeat(headers.timestamp, receivedAt)) {
      const reason = INGEST_REJECTION_REASONS.staleHeartbeat;
      return this.reject(tx, record, reason, new DeviceAuthenticationError(reason));
    }
    const claim = this.heartbeats.claim(
      [record.deviceId, headers.nonce, headers.signature.toString('base64')].join('|'),
    );
    if (claim.kind === 'replay') {
      return { kind: 'beat_again', answer: claim.answer };
    }
    attempt.claim = claim;
    const decision = this.heartbeatLimit.hit(record.deviceId);
    if (!decision.allowed) {
      const limited = new IngestRateLimitedError(decision.retryAfterSeconds);
      return this.reject(tx, record, INGEST_REJECTION_REASONS.rateLimited, limited);
    }
    const body = heartbeatBodySchema.safeParse((parsed ?? tryParse(request.rawBody))?.body);
    if (!body.success) {
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.batchInvalid,
        'The body does not match the heartbeat schema.',
      );
    }
    const upToDate = body.data.pendingEvents === 0;
    if (upToDate) {
      const heard = heardAt(headers.timestamp, receivedAt);
      await this.repository.markUpToDate(tx, record.deviceId, heard);
    }
    return {
      kind: 'beat',
      response: { serverTime: receivedAt.toISOString(), lastSeq: record.lastSeq, upToDate },
    };
  }

  private deviceLimit(record: AuthRecord): IngestRateLimitedError | null {
    const decision = this.guards.perDevice.hit(record.deviceId);
    return decision.allowed ? null : new IngestRateLimitedError(decision.retryAfterSeconds);
  }

  private async authenticateAndApply(
    tx: TenantTransaction,
    request: IngestRequest,
    headers: SignatureHeaders,
    keyId: ParsedDeviceKeyId,
    receivedAt: Date,
    attempt: Attempt,
  ): Promise<Outcome> {
    return this.withProvenDevice(tx, request, headers, keyId, (device) =>
      this.applyOnce(tx, request, headers, device, receivedAt, attempt),
    );
  }

  private async applyOnce(
    tx: TenantTransaction,
    request: IngestRequest,
    headers: SignatureHeaders,
    { record: known, secret, parsed: verified }: Proven,
    receivedAt: Date,
    attempt: Attempt,
  ): Promise<Outcome> {
    const claim = this.replays.claim(
      [known.deviceId, request.route, headers.nonce, headers.signature.toString('base64')].join(
        '|',
      ),
    );
    if (claim.kind === 'replay') {
      this.logger.info(
        { deviceId: known.deviceId, route: request.route },
        'replayed attendance request answered from memory',
      );
      return { kind: 'replay', answer: claim.answer };
    }
    attempt.claim = claim;
    const limited = this.deviceLimit(known);
    if (limited !== null) {
      return this.reject(tx, known, INGEST_REJECTION_REASONS.rateLimited, limited);
    }
    const parsed = verified ?? tryParse(request.rawBody);
    if (parsed === null) {
      // Reached only with a proven signature over the raw bytes.
      return this.reject(
        tx,
        known,
        INGEST_REJECTION_REASONS.bodyUnreadable,
        new DeviceAuthenticationError('body'),
      );
    }
    const applied = await this.batches.apply(
      tx,
      known,
      secret,
      request.route,
      parsed.body,
      receivedAt,
      (status) => this.stateRefusal(request.route, { ...known, status }),
    );
    if ('refusal' in applied) {
      const { reason, error } = applied.refusal;
      return this.reject(tx, { ...known, status: applied.status }, reason, error);
    }
    return { kind: 'accepted', ...applied };
  }

  private limitBeforeAuth(sourceAddress: string, deviceId: string): void {
    const bucket = addressBucket(sourceAddress);
    // Two buckets: a flood from one address reaches no further than its own limits and never spends
    // the budget the same device draws from on another address, and rotating device ids does not
    // escape the per-address cap. A refused address gets no per-device window.
    this.enforce(this.guards.perAddress, bucket, deviceId);
    this.enforce(this.guards.beforeAuth, `${bucket}|${deviceId}`, deviceId);
  }

  private enforce(limiter: FixedWindowRateLimiter, key: string, claimedDeviceId: string): void {
    const decision = limiter.hit(key);
    if (!decision.allowed) {
      securityEvent(this.logger, 'rate_limit.rejected', {
        reason: 'pre_authentication',
        claimedDeviceId,
      });
      throw new IngestRateLimitedError(decision.retryAfterSeconds);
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

  /** Records a refusal for a known device, and hands back the error to throw after commit. */
  private async reject(
    tx: TenantTransaction,
    record: AuthRecord,
    reason: RejectionReason,
    error: Error,
  ): Promise<Refused> {
    await this.trail.rejected(tx, record, reason);
    return { kind: 'rejected', error };
  }
}
