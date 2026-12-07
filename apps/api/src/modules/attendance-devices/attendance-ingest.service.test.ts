import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { InMemoryAttendanceRepository } from '../../../test/support/in-memory-attendance-repository.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AesGcmSecretSealer } from '../../platform/crypto/secret-sealer.js';
import type { Clock } from '../../platform/events/clock.js';
import { AttendanceDeviceError } from './attendance-device.errors.js';
import {
  DeviceAuthenticationError,
  DeviceInactiveError,
  IngestRateLimitedError,
} from './attendance-device.errors.js';
import type { DeviceCaller } from './attendance-device.model.js';
import { AttendanceDeviceService } from './attendance-device.service.js';
import { AttendanceIngestService, INGEST_REJECTION_REASONS } from './attendance-ingest.service.js';
import { DEVICE_HEADERS, computeSignature, signingString } from './ingest-signature.js';
import { FixedWindowRateLimiter, NonceCache } from './replay-guards.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const LOCATION = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const ENROLLER: DeviceCaller = {
  tenantId: TENANT,
  userId: 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0',
  orgId: 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0',
};
const APPROVER: DeviceCaller = { ...ENROLLER, userId: 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0' };

class FakeClock implements Clock {
  ms = Date.UTC(2026, 11, 7, 5, 0, 0);
  now(): Date {
    return new Date(this.ms);
  }
}

const EVENT = {
  seq: 1,
  workerRef: 'W-1001',
  deviceTime: '2026-12-07T05:00:00Z',
  direction: 'in',
  verificationMethod: 'device_verified',
} as const;

interface Rig {
  readonly ingest: AttendanceIngestService;
  readonly repository: InMemoryAttendanceRepository;
  readonly audit: ReturnType<typeof vi.fn>;
  readonly clock: FakeClock;
  readonly deviceId: string;
  readonly keyId: string;
  readonly secret: Buffer;
  readonly sign: (
    body: unknown,
    overrides?: Partial<Record<string, string>>,
  ) => Record<string, string>;
  readonly activate: () => Promise<void>;
}

let nonceCounter = 0;
const freshNonce = (): string => `nonce-${String(++nonceCounter).padStart(16, '0')}`;

async function rig(
  options: { approve?: boolean; ratePerMinute?: number; preAuthPerMinute?: number } = {},
): Promise<Rig> {
  const repository = new InMemoryAttendanceRepository();
  repository.projects.add(PROJECT);
  repository.locations.add(LOCATION);
  const audit = vi.fn().mockResolvedValue({ seq: 1, hash: 'h' });
  const auditStub = createStub<Pick<AuditWriter, 'record'>>({ record: audit });
  const clock = new FakeClock();
  const sealer = new AesGcmSecretSealer(new Map([['v1', randomBytes(32)]]), 'v1');
  const database = repository.database();
  const registry = new AttendanceDeviceService(database, repository, auditStub, sealer, clock, {
    info: vi.fn(),
  });
  const enrolled = await registry.enrol(ENROLLER, PROJECT, {
    clientId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: 'Gate 1',
    kind: 'turnstile',
    locationId: LOCATION,
  });
  const activate = async (): Promise<void> => {
    await registry.approve(APPROVER, PROJECT, enrolled.device.id, 1);
  };
  if (options.approve !== false) {
    await activate();
  }
  audit.mockClear();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ingest = new AttendanceIngestService(
    database,
    repository,
    auditStub,
    sealer,
    clock,
    { signatureWindowSeconds: 300, skewLimitSeconds: 300, maxEventsPerBatch: 100 },
    {
      beforeAuth: new FixedWindowRateLimiter(clock, options.preAuthPerMinute ?? 1_000),
      perDevice: new FixedWindowRateLimiter(clock, options.ratePerMinute ?? 60),
      auditThrottle: new FixedWindowRateLimiter(clock, 10),
      nonces: new NonceCache(clock, 600_000),
    },
    logger,
  );
  const keyId = enrolled.credential?.keyId ?? '';
  const secret = Buffer.from(enrolled.credential?.secret ?? '', 'base64url');
  const sign = (body: unknown, overrides: Partial<Record<string, string>> = {}) => {
    const timestamp = Math.floor(clock.ms / 1_000);
    const nonce = overrides[DEVICE_HEADERS.nonce] ?? freshNonce();
    const signature = computeSignature(
      secret,
      signingString({ keyId, timestamp, nonce, body }),
    ).toString('base64url');
    return {
      [DEVICE_HEADERS.keyId]: keyId,
      [DEVICE_HEADERS.timestamp]: String(timestamp),
      [DEVICE_HEADERS.nonce]: nonce,
      [DEVICE_HEADERS.signature]: signature,
      ...overrides,
    };
  };
  return {
    ingest,
    repository,
    audit,
    clock,
    deviceId: enrolled.device.id,
    keyId,
    secret,
    sign,
    activate,
  };
}

describe('accepted batches', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });

  it('stores events with the server receive time and answers per event', async () => {
    const body = { events: [EVENT, { ...EVENT, seq: 2, direction: 'out' }] };

    const response = await r.ingest.ingest({
      headers: r.sign(body),
      body,
      sourceAddress: '203.0.113.7',
    });

    expect(response.receivedAt).toBe('2026-12-07T05:00:00.000Z');
    expect(response.results).toEqual([
      { seq: 1, status: 'accepted', flags: [] },
      { seq: 2, status: 'accepted', flags: [] },
    ]);
    expect(r.repository.ingest.get(`${r.deviceId}:1`)).toMatchObject({
      workerRef: 'W-1001',
      verificationMethod: 'device_verified',
      receivedAt: new Date('2026-12-07T05:00:00.000Z'),
    });
  });

  it('is idempotent on (device, seq): a repeated event is reported as a duplicate, stored once', async () => {
    const body = { events: [EVENT] };
    await r.ingest.ingest({ headers: r.sign(body), body, sourceAddress: '203.0.113.7' });

    const again = await r.ingest.ingest({
      headers: r.sign(body),
      body,
      sourceAddress: '203.0.113.7',
    });

    expect(again.results).toEqual([{ seq: 1, status: 'duplicate', flags: [] }]);
    expect(r.repository.ingest.size).toBe(1);
  });

  it('flags a device clock beyond the limit but keeps the event and its own time', async () => {
    const body = { events: [{ ...EVENT, deviceTime: '2026-12-07T05:10:00Z' }] };

    const response = await r.ingest.ingest({
      headers: r.sign(body),
      body,
      sourceAddress: '203.0.113.7',
    });

    expect(response.results[0]).toEqual({ seq: 1, status: 'accepted', flags: ['CLOCK_SKEW'] });
    expect(r.repository.ingest.get(`${r.deviceId}:1`)).toMatchObject({
      deviceTime: new Date('2026-12-07T05:10:00.000Z'),
      skewSeconds: 600,
      skewFlagged: true,
    });
  });

  it('does not flag skew inside the limit', async () => {
    const body = { events: [{ ...EVENT, deviceTime: '2026-12-07T04:56:00Z' }] };

    const response = await r.ingest.ingest({
      headers: r.sign(body),
      body,
      sourceAddress: '203.0.113.7',
    });

    expect(response.results[0]?.flags).toEqual([]);
  });

  it('writes no audit event for accepted events (volume)', async () => {
    const body = { events: [EVENT] };
    await r.ingest.ingest({ headers: r.sign(body), body, sourceAddress: '203.0.113.7' });

    expect(r.audit).not.toHaveBeenCalled();
  });
});

describe('authentication', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });
  const body = { events: [EVENT] };

  it('rejects a wrong signature, audits it, and stores nothing', async () => {
    const headers = { ...r.sign(body), [DEVICE_HEADERS.signature]: 'A'.repeat(43) };

    await expect(
      r.ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);

    expect(r.repository.ingest.size).toBe(0);
    expect(r.audit).toHaveBeenCalledTimes(1);
    expect(r.audit.mock.calls[0]?.[1]).toMatchObject({
      actorType: 'api_key',
      actorId: r.deviceId,
      action: 'attendance_ingest.rejected',
      after: { reason: INGEST_REJECTION_REASONS.badSignature },
    });
  });

  it('rejects a body changed after signing', async () => {
    const headers = r.sign(body);
    const tampered = { events: [{ ...EVENT, workerRef: 'W-9999' }] };

    await expect(
      r.ingest.ingest({ headers, body: tampered, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);
    expect(r.repository.ingest.size).toBe(0);
  });

  it('rejects a signature made with another secret', async () => {
    const other = await rig();
    const headers = { ...other.sign(body), [DEVICE_HEADERS.keyId]: r.keyId };

    await expect(
      r.ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);
  });

  it('rejects a replayed request (same nonce) even though the signature is valid', async () => {
    const headers = r.sign(body);
    await r.ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' });

    await expect(
      r.ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);
    expect(r.audit.mock.calls.at(-1)?.[1]).toMatchObject({
      after: { reason: INGEST_REJECTION_REASONS.replayedNonce },
    });
  });

  it('rejects a timestamp outside the window before any database work', async () => {
    const headers = r.sign(body);
    r.clock.ms += 301_000;

    await expect(
      r.ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);
    expect(r.audit).not.toHaveBeenCalled();
  });

  it('answers the same 401 for missing headers, a malformed key id and an unknown device', async () => {
    const unknownKey = r.keyId.replace(r.deviceId, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd');
    const cases = [
      {},
      { ...r.sign(body), [DEVICE_HEADERS.keyId]: 'nonsense' },
      { ...r.sign(body), [DEVICE_HEADERS.keyId]: unknownKey },
    ];

    for (const headers of cases) {
      const error = await r.ingest
        .ingest({ headers, body, sourceAddress: '203.0.113.7' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(DeviceAuthenticationError);
      expect((error as DeviceAuthenticationError).message).toBe(
        'The device could not be authenticated.',
      );
    }
    // Nothing to attribute an audit event to, so nothing is audited.
    expect(r.audit).not.toHaveBeenCalled();
  });

  it('caps the rejected-ingest audit events per device', async () => {
    for (let index = 0; index < 15; index += 1) {
      const headers = { ...r.sign(body), [DEVICE_HEADERS.signature]: 'A'.repeat(43) };
      await r.ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' }).catch(() => undefined);
    }

    expect(r.audit).toHaveBeenCalledTimes(10);
  });
});

describe('device state and limits', () => {
  const body = { events: [EVENT] };

  it('refuses a device that was never approved, with 403 and an audit event', async () => {
    const r = await rig({ approve: false });

    await expect(
      r.ingest.ingest({ headers: r.sign(body), body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceInactiveError);
    expect(r.repository.ingest.size).toBe(0);
    expect(r.audit.mock.calls[0]?.[1]).toMatchObject({
      after: { reason: INGEST_REJECTION_REASONS.deviceNotActive, deviceStatus: 'pending' },
    });
  });

  it('rate-limits one device with Retry-After seconds', async () => {
    const r = await rig({ ratePerMinute: 2 });
    for (let seq = 1; seq <= 2; seq += 1) {
      const batch = { events: [{ ...EVENT, seq }] };
      await r.ingest.ingest({ headers: r.sign(batch), body: batch, sourceAddress: '203.0.113.7' });
    }

    const batch = { events: [{ ...EVENT, seq: 3 }] };
    const error = await r.ingest
      .ingest({ headers: r.sign(batch), body: batch, sourceAddress: '203.0.113.7' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(IngestRateLimitedError);
    expect((error as IngestRateLimitedError).retryAfterSeconds).toBeGreaterThan(0);
    expect(r.repository.ingest.size).toBe(2);
  });
});

describe('pre-authentication limit', () => {
  it('lets a stranger flooding a known key id use up only their own bucket', async () => {
    const r = await rig({ preAuthPerMinute: 3 });
    const body = { events: [EVENT] };
    const forged = { ...r.sign(body), [DEVICE_HEADERS.signature]: 'A'.repeat(43) };

    const attempts: unknown[] = [];
    for (let index = 0; index < 6; index += 1) {
      attempts.push(
        await r.ingest
          .ingest({ headers: forged, body, sourceAddress: '198.51.100.99' })
          .catch((error: unknown) => error),
      );
    }
    const real = await r.ingest.ingest({
      headers: r.sign(body),
      body,
      sourceAddress: '203.0.113.7',
    });

    expect(attempts.filter((error) => error instanceof IngestRateLimitedError)).toHaveLength(3);
    expect(real.results[0]?.status).toBe('accepted');
  });
});

describe('payload rules', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });

  it.each([
    ['a biometric template', { ...EVENT, template: 'AAAA' }],
    ['an image', { ...EVENT, photo: 'data:image/png;base64,AAAA' }],
    ['a worker name', { ...EVENT, workerName: 'Someone' }],
  ])('refuses a signed event that carries %s, and stores nothing', async (_label, event) => {
    const body = { events: [event] };

    const error = await r.ingest
      .ingest({ headers: r.sign(body), body, sourceAddress: '203.0.113.7' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AttendanceDeviceError);
    expect((error as AttendanceDeviceError).status).toBe(400);
    expect(r.repository.ingest.size).toBe(0);
  });

  it('refuses a batch above the configured size and duplicate seq numbers', async () => {
    const duplicate = { events: [EVENT, EVENT] };
    await expect(
      r.ingest.ingest({
        headers: r.sign(duplicate),
        body: duplicate,
        sourceAddress: '203.0.113.7',
      }),
    ).rejects.toBeInstanceOf(AttendanceDeviceError);

    const big = { events: Array.from({ length: 101 }, (_unused, i) => ({ ...EVENT, seq: i + 1 })) };
    await expect(
      r.ingest.ingest({ headers: r.sign(big), body: big, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(AttendanceDeviceError);
    expect(r.repository.ingest.size).toBe(0);
  });

  it('rolls the whole batch back when one event is refused', async () => {
    const body = { events: [EVENT, { ...EVENT, seq: 2, direction: 'sideways' }] };

    await expect(
      r.ingest.ingest({ headers: r.sign(body), body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(AttendanceDeviceError);
    expect(r.repository.ingest.size).toBe(0);
  });
});
