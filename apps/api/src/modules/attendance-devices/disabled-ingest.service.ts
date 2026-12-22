/**
 * Device ingest while attendance is switched off. A request with a valid signature gets 503
 * `MODULE_DISABLED` (the controller adds a long `Retry-After`), so the device keeps its events.
 * An address over its limit gets the same 429 as while attendance is on, and an unreadable device
 * secret the same 503. Everyone else gets the 404 of any route of a switched-off module.
 * Nothing is written.
 */
import type { PinoLogger } from 'nestjs-pino';
import type { SecretSealer } from '../../platform/crypto/secret-sealer.js';
import type { Database } from '../../platform/database/database.js';
import { HMAC_CREDENTIAL_CLASSES } from '../../platform/database/schema/index.js';
import { ModuleDisabledError } from '../../platform/modules/module-disabled.error.js';
import { securityEvent } from '../../platform/logging/security-event.js';
import { addressBucket } from './address-bucket.js';
import type { AttendanceDeviceRepository } from './attendance-device.repository.js';
import { IngestRateLimitedError } from './attendance-device.errors.js';
import { type ParsedDeviceKeyId, parseDeviceKeyId } from './device-credential.js';
import {
  type HeaderValue,
  parseSignatureHeaders,
  type SignatureHeaders,
} from './ingest-signature.js';
import { openDeviceSecret } from './open-device-secret.js';
import { verifyNothing, verifyRequest } from './ingest-verifier.js';
import type { FixedWindowRateLimiter } from './replay-guards.js';

export interface DisabledIngestRequest {
  readonly headers: Readonly<Record<string, HeaderValue>>;
  readonly rawBody: Uint8Array;
  readonly sourceAddress: string;
}

export interface DisabledIngestGuards {
  readonly perAddress: FixedWindowRateLimiter;
  readonly failedSignatures: FixedWindowRateLimiter;
}

export class DisabledIngestService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: Pick<AttendanceDeviceRepository, 'findAuthRecord'>,
    private readonly sealer: SecretSealer,
    private readonly guards: DisabledIngestGuards,
    private readonly logger: Pick<PinoLogger, 'info' | 'warn' | 'error'>,
  ) {}

  /** Always refuses; the status says whether the signature proved a device. */
  async refuse(request: DisabledIngestRequest): Promise<never> {
    const headers = parseSignatureHeaders(request.headers);
    const keyId = headers === null ? null : parseDeviceKeyId(headers.keyId);
    const bucket = addressBucket(request.sourceAddress);
    if (headers === null || keyId === null) {
      throw new ModuleDisabledError();
    }
    // Not a 404: a device behind a busy address must retry, not conclude its events are unwanted.
    const decision = this.guards.perAddress.hit(bucket);
    if (!decision.allowed) {
      securityEvent(this.logger, 'rate_limit.rejected', {
        reason: 'pre_authentication',
        claimedDeviceId: keyId.deviceId,
      });
      throw new IngestRateLimitedError(decision.retryAfterSeconds);
    }
    if (!(await this.isSigned(headers, keyId, request.rawBody, bucket))) {
      throw new ModuleDisabledError();
    }
    this.logger.info(
      { deviceId: keyId.deviceId },
      'attendance is switched off: a signed device request was told to retry',
    );
    throw new ModuleDisabledError(503);
  }

  private isSigned(
    headers: SignatureHeaders,
    keyId: ParsedDeviceKeyId,
    rawBody: Uint8Array,
    bucket: string,
  ): Promise<boolean> {
    return this.database.withScope(
      { tenantId: keyId.tenantId, projectId: keyId.projectId },
      async (tx) => {
        const record = await this.repository.findAuthRecord(tx, keyId.deviceId);
        if (
          record?.tenantId !== keyId.tenantId ||
          !record.credential ||
          !HMAC_CREDENTIAL_CLASSES.includes(record.credentialClass)
        ) {
          // Same MAC work as for a known device, so timing does not tell them apart.
          verifyNothing(headers, rawBody);
          return false;
        }
        const secret = openDeviceSecret(this.sealer, this.logger, record, record.credential);
        try {
          return verifyRequest(headers, rawBody, secret, {
            limiter: this.guards.failedSignatures,
            key: `${bucket}|${record.deviceId}`,
          }).ok;
        } finally {
          secret.fill(0);
        }
      },
    );
  }
}
