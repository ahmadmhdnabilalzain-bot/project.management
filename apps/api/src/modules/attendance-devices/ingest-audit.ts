import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { type SecurityEventName, securityEvent } from '../../platform/logging/security-event.js';
import type { AuthRecord } from './attendance-device.repository.js';
import { type FixedWindowRateLimiter, SuppressedCounts } from './replay-guards.js';

/** Why a request was turned away. Written to the audit log and the server log, never to the device. */
export const INGEST_REJECTION_REASONS = {
  badSignature: 'bad_signature',
  bodyUnreadable: 'body_unreadable',
  deviceNotActive: 'device_not_active',
  deviceRevoked: 'device_revoked',
  noActiveCredential: 'no_active_credential',
  rateLimited: 'rate_limited',
  sequenceReused: 'sequence_reused',
  staleHeartbeat: 'stale_heartbeat',
} as const;

export type RejectionReason =
  (typeof INGEST_REJECTION_REASONS)[keyof typeof INGEST_REJECTION_REASONS];

const SECURITY_EVENTS: Readonly<Record<RejectionReason, SecurityEventName>> = {
  bad_signature: 'signature.verification_failed',
  body_unreadable: 'policy.denied',
  no_active_credential: 'signature.verification_failed',
  device_not_active: 'policy.denied',
  device_revoked: 'policy.denied',
  rate_limited: 'rate_limit.rejected',
  sequence_reused: 'policy.denied',
  stale_heartbeat: 'policy.denied',
};

/** Accepted and stored, but worth a trail of its own: the device's employer is not active. */
const EMPLOYER_INACTIVE = 'employer_inactive';
type TrailReason = RejectionReason | typeof EMPLOYER_INACTIVE;

type DeviceTarget = Pick<AuthRecord, 'tenantId' | 'projectId' | 'deviceId' | 'status'>;

interface SuppressedTarget {
  readonly device: DeviceTarget;
  readonly reason: TrailReason;
}

/**
 * The audit and security-log trail of a known device. Each (device, reason) has its own throttle
 * bucket, and no reason is reached both with and without a proven signature, so unverified traffic
 * never silences the audit of a verified request. What a bucket holds back is counted and reported
 * when its window closes.
 */
export class IngestAuditTrail {
  private readonly suppressed = new SuppressedCounts<SuppressedTarget>();

  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
    private readonly throttle: FixedWindowRateLimiter,
    private readonly logger: Pick<PinoLogger, 'warn' | 'error'>,
  ) {}

  /** A refused request: always logged, audited within the bucket's budget. */
  async rejected(
    tx: TenantTransaction,
    device: DeviceTarget,
    reason: RejectionReason,
  ): Promise<void> {
    securityEvent(this.logger, SECURITY_EVENTS[reason], { deviceId: device.deviceId, reason });
    if (this.admit(device, reason, 1)) {
      await this.write(tx, device, 'attendance_ingest.rejected', {
        reason,
        deviceStatus: device.status,
      });
    }
  }

  /** `events` sequence numbers of an authenticated batch came back with other content. */
  async sequenceReused(tx: TenantTransaction, device: DeviceTarget, events: number): Promise<void> {
    const reason = INGEST_REJECTION_REASONS.sequenceReused;
    securityEvent(this.logger, SECURITY_EVENTS[reason], {
      deviceId: device.deviceId,
      reason,
      events,
    });
    if (this.admit(device, reason, events)) {
      await this.write(tx, device, 'attendance_ingest.sequence_reused', { reason, events });
    }
  }

  /** `events` of a device whose employer is not active on the project were stored flagged. */
  async employerInactive(
    tx: TenantTransaction,
    device: DeviceTarget,
    events: number,
  ): Promise<void> {
    const reason = EMPLOYER_INACTIVE;
    this.logger.warn(
      { deviceId: device.deviceId, reason, events },
      'attendance events stored from a device whose employer is not active',
    );
    if (this.admit(device, reason, events)) {
      await this.write(tx, device, 'attendance_ingest.employer_inactive', { reason, events });
    }
  }

  /**
   * Writes one `audit_suppressed` event for every closed window that held something back. A count
   * that cannot be written is kept for the next call, and the failure is logged.
   */
  async reportSuppressed(): Promise<void> {
    const now = this.clock.now().getTime();
    for (const { context, count } of this.suppressed.takeClosed(now)) {
      const { device, reason } = context;
      this.logger.warn(
        { deviceId: device.deviceId, reason, suppressed: count },
        'ingest audit events suppressed by the throttle',
      );
      try {
        await this.database.withScope(
          { tenantId: device.tenantId, projectId: device.projectId },
          (tx) =>
            this.write(tx, device, 'attendance_ingest.audit_suppressed', {
              reason,
              suppressed: count,
            }),
        );
      } catch (error) {
        this.suppressed.add(this.bucket(device, reason), context, count, now);
        this.logger.error(
          { deviceId: device.deviceId, reason, suppressed: count, err: error },
          'suppressed ingest audit count cannot be written',
        );
      }
    }
  }

  private bucket(device: DeviceTarget, reason: TrailReason): string {
    return `${device.deviceId}|${reason}`;
  }

  private admit(device: DeviceTarget, reason: TrailReason, weight: number): boolean {
    const key = this.bucket(device, reason);
    const decision = this.throttle.hit(key);
    if (!decision.allowed) {
      const closesMs = this.clock.now().getTime() + decision.retryAfterSeconds * 1_000;
      this.suppressed.add(key, { device, reason }, weight, closesMs);
    }
    return decision.allowed;
  }

  private async write(
    tx: TenantTransaction,
    device: DeviceTarget,
    action: string,
    after: Readonly<Record<string, string | number>>,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'api_key',
      actorId: device.deviceId,
      deviceId: device.deviceId,
      action,
      recordType: 'attendance_device',
      recordId: device.deviceId,
      after,
    });
  }
}
