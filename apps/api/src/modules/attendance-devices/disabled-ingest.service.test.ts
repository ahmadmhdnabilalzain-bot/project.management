import { describe, expect, it, vi } from 'vitest';
import { systemClock } from '../../platform/events/clock.js';
import type { SecretSealer } from '../../platform/crypto/secret-sealer.js';
import { AttendanceDeviceError, IngestRateLimitedError } from './attendance-device.errors.js';
import type { AuthRecord } from './attendance-device.repository.js';
import { formatDeviceKeyId } from './device-credential.js';
import { DisabledIngestService } from './disabled-ingest.service.js';
import { DEVICE_HEADERS } from './ingest-signature.js';
import { FixedWindowRateLimiter } from './replay-guards.js';

const IDS = {
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  projectId: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  deviceId: 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1',
};
const request = {
  headers: {
    [DEVICE_HEADERS.keyId]: formatDeviceKeyId(IDS.tenantId, IDS.projectId, IDS.deviceId),
    [DEVICE_HEADERS.timestamp]: String(Math.floor(Date.now() / 1_000)),
    [DEVICE_HEADERS.nonce]: 'n'.repeat(24),
    [DEVICE_HEADERS.signature]: 's'.repeat(43),
  },
  rawBody: new TextEncoder().encode('{"events":[]}'),
  sourceAddress: '203.0.113.7',
};

function service(requestsPerMinute: number, record: AuthRecord | null = null) {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const sealer = {
    open: () => {
      throw new Error('wrong key');
    },
  } as unknown as SecretSealer;
  return {
    logger,
    target: new DisabledIngestService(
      { withScope: (_scope, work) => work({} as never) },
      { findAuthRecord: () => Promise.resolve(record) },
      sealer,
      {
        perAddress: new FixedWindowRateLimiter(systemClock, requestsPerMinute),
        failedSignatures: new FixedWindowRateLimiter(systemClock, 10),
      },
      logger,
    ),
  };
}

describe('device ingest while attendance is off', () => {
  it('tells an address over its limit to retry, not that the route is gone', async () => {
    const { target, logger } = service(1);
    await expect(target.refuse(request)).rejects.toMatchObject({ status: 404 });

    await expect(target.refuse(request)).rejects.toThrow(IngestRateLimitedError);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('logs an unreadable device secret and answers as the live endpoint does', async () => {
    const record = {
      ...IDS,
      credentialClass: 'vendor_hmac',
      credential: { id: 'c1', sealingKeyId: 'v0', sealedSecret: new Uint8Array(1) },
    } as unknown as AuthRecord;
    const { target, logger } = service(10, record);

    await expect(target.refuse(request)).rejects.toThrow(AttendanceDeviceError);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: IDS.deviceId }),
      'device secret cannot be opened',
    );
  });
});
