import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { InMemoryAttendanceRepository } from '../../../test/support/in-memory-attendance-repository.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AesGcmSecretSealer } from '../../platform/crypto/secret-sealer.js';
import type { Clock } from '../../platform/events/clock.js';
import {
  AttendanceDeviceError,
  DeviceAuthenticationError,
  DeviceInactiveError,
  DeviceRevokedError,
  IngestRateLimitedError,
} from './attendance-device.errors.js';
import type { DeviceCaller } from './attendance-device.model.js';
import { formatDeviceKeyId } from './device-credential.js';
import { AttendanceDeviceService } from './attendance-device.service.js';
import {
  AttendanceIngestService,
  INGEST_REJECTION_REASONS,
  type IngestRoute,
  addressBucket,
} from './attendance-ingest.service.js';
import { DEVICE_HEADERS, computeSignature, signingString } from './ingest-signature.js';
import { FixedWindowRateLimiter } from './replay-guards.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const LOCATION = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const BATCH = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ENROLLER: DeviceCaller = {
  tenantId: TENANT,
  userId: 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0',
  orgId: 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0',
};
const APPROVER: DeviceCaller = { ...ENROLLER, userId: 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0' };
const ADDRESS = '203.0.113.7';

class FakeClock implements Clock {
  ms = Date.UTC(2026, 11, 7, 5, 0, 0);
  now(): Date {
    return new Date(this.ms);
  }
}

const event = (deviceSeq: number, overrides: Record<string, unknown> = {}) => ({
  deviceSeq,
  workerRef: 'W-1001',
  deviceTime: '2026-12-07T05:00:00Z',
  direction: 'in',
  verificationMethod: 'device_verified',
  ...overrides,
});
const batch = (events: unknown[], overrides: Record<string, unknown> = {}) => ({
  batchId: BATCH,
  sentAtDeviceTime: '2026-12-07T05:00:00Z',
  events,
  ...overrides,
});

interface Signed {
  readonly headers: Record<string, string>;
  readonly rawBody: Buffer;
}

interface Rig {
  readonly ingest: AttendanceIngestService;
  readonly registry: AttendanceDeviceService;
  readonly repository: InMemoryAttendanceRepository;
  readonly audit: ReturnType<typeof vi.fn>;
  readonly clock: FakeClock;
  readonly deviceId: string;
  readonly keyId: string;
  readonly secret: Buffer;
  readonly sign: (body: unknown, overrides?: Record<string, string>) => Signed;
  readonly send: (
    signed: Signed,
    route?: IngestRoute,
    address?: string,
  ) => ReturnType<AttendanceIngestService['ingest']>;
}

let nonceCounter = 0;
const freshNonce = (): string => `nonce-${String(++nonceCounter).padStart(16, '0')}`;

interface RigOptions {
  approve?: boolean;
  ratePerMinute?: number;
  preAuthPerMinute?: number;
  perAddressPerMinute?: number;
  credentialClass?: 'vendor_hmac' | 'managed_web';
}

async function rig(options: RigOptions = {}): Promise<Rig> {
  const repository = new InMemoryAttendanceRepository();
  repository.projects.add(PROJECT);
  repository.locations.add(LOCATION);
  repository.organisations.add(ENROLLER.orgId);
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
    mode: 'unattended',
    credentialClass: options.credentialClass ?? 'vendor_hmac',
  });
  if (options.approve !== false) {
    await registry.approve(APPROVER, PROJECT, enrolled.device.id, 1);
  }
  audit.mockClear();
  const ingest = new AttendanceIngestService(
    database,
    repository,
    auditStub,
    sealer,
    clock,
    { skewLimitSeconds: 300, maxEventsPerBatch: 100 },
    {
      perAddress: new FixedWindowRateLimiter(clock, options.perAddressPerMinute ?? 10_000),
      beforeAuth: new FixedWindowRateLimiter(clock, options.preAuthPerMinute ?? 10_000),
      perDevice: new FixedWindowRateLimiter(clock, options.ratePerMinute ?? 60),
      auditThrottle: new FixedWindowRateLimiter(clock, 10),
    },
    { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  );
  const deviceId = enrolled.device.id;
  const keyId = enrolled.credential?.keyId ?? '';
  const secret = Buffer.from(enrolled.credential?.secret ?? '', 'base64url');
  const sign = (body: unknown, overrides: Record<string, string> = {}): Signed => {
    const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
    const nonce = freshNonce();
    const timestamp = Math.floor(clock.ms / 1_000);
    const signature = computeSignature(
      secret,
      signingString({ keyId, timestamp, nonce, body }),
    ).toString('base64url');
    return {
      rawBody,
      headers: {
        [DEVICE_HEADERS.keyId]: keyId,
        [DEVICE_HEADERS.timestamp]: String(timestamp),
        [DEVICE_HEADERS.nonce]: nonce,
        [DEVICE_HEADERS.signature]: signature,
        ...overrides,
      },
    };
  };
  const send = (signed: Signed, route: IngestRoute = 'ingest', address: string = ADDRESS) =>
    ingest.ingest({
      route,
      headers: signed.headers,
      rawBody: signed.rawBody,
      sourceAddress: address,
    });
  return { ingest, registry, repository, audit, clock, deviceId, keyId, secret, sign, send };
}

const reject = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

describe('accepted batches', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });

  it('stores events with the server receive time and answers once per event, in order', async () => {
    const body = batch([event(2, { direction: 'out' }), event(1)]);

    const response = await r.send(r.sign(body));

    expect(response.receivedAt).toBe('2026-12-07T05:00:00.000Z');
    expect(response.results).toEqual([
      { deviceSeq: 2, status: 'accepted', flags: [] },
      { deviceSeq: 1, status: 'accepted', flags: [] },
    ]);
    expect(r.repository.ingest.get(`${r.deviceId}:1`)).toMatchObject({
      workerRef: 'W-1001',
      verificationMethod: 'device_verified',
      batchId: BATCH,
      quarantined: false,
      receivedAt: new Date('2026-12-07T05:00:00.000Z'),
    });
    expect(r.repository.ingest.get(`${r.deviceId}:1`)?.payloadHash).toHaveLength(32);
  });

  it('moves last_seq to the highest accepted sequence number', async () => {
    await r.send(r.sign(batch([event(5), event(3)])));
    await r.send(r.sign(batch([event(4)])));

    expect(r.repository.lastSeq.get(r.deviceId)).toBe(5);
  });

  it('keeps a managed device list state', async () => {
    await r.send(r.sign(batch([event(1, { listState: 'stale' })])));

    expect(r.repository.ingest.get(`${r.deviceId}:1`)?.listState).toBe('stale');
  });

  it('writes no audit event for accepted events (volume)', async () => {
    await r.send(r.sign(batch([event(1)])));

    expect(r.audit).not.toHaveBeenCalled();
  });
});

describe('idempotency and sequence reuse', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });

  it('answers a repeated batch with duplicates and stores it once (replay protection is the inbox key)', async () => {
    const body = batch([event(1), event(2)]);
    const signed = r.sign(body);
    await r.send(signed);

    // The very same signed request, byte for byte: still valid, and harmless.
    const again = await r.send(signed);

    expect(again.results.map((x) => x.status)).toEqual(['duplicate', 'duplicate']);
    expect(r.repository.ingest.size).toBe(2);
  });

  it('rejects a reused sequence number with other content per event and applies the rest', async () => {
    await r.send(r.sign(batch([event(1)])));
    const body = batch([event(1, { workerRef: 'W-9999' }), event(2)], {
      batchId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });

    const response = await r.send(r.sign(body));

    expect(response.results).toEqual([
      { deviceSeq: 1, status: 'rejected', code: 'SEQUENCE_REUSED', flags: [] },
      { deviceSeq: 2, status: 'accepted', flags: [] },
    ]);
    expect(r.repository.ingest.get(`${r.deviceId}:1`)?.workerRef).toBe('W-1001');
    expect(r.repository.ingest.has(`${r.deviceId}:2`)).toBe(true);
    expect(r.audit.mock.calls[0]?.[1]).toMatchObject({
      action: 'attendance_ingest.sequence_reused',
      after: { reason: INGEST_REJECTION_REASONS.sequenceReused, events: 1 },
    });
  });

  it('treats a different direction as different content', async () => {
    await r.send(r.sign(batch([event(1)])));

    const response = await r.send(r.sign(batch([event(1, { direction: 'out' })])));

    expect(response.results[0]).toMatchObject({ status: 'rejected', code: 'SEQUENCE_REUSED' });
  });

  it('serialises concurrent uploads of one event: exactly one is accepted', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => r.send(r.sign(batch([event(1)])))),
    );

    const statuses = results.flatMap((x) => x.results.map((y) => y.status));
    expect(statuses.filter((s) => s === 'accepted')).toHaveLength(1);
    expect(statuses.filter((s) => s === 'duplicate')).toHaveLength(5);
  });
});

describe('no time-based rejection (clock skew is a flag, never an authentication failure)', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });

  it.each([
    ['a batch signed years ago', 1_500_000_000],
    ['a batch signed in the far future', 4_102_444_800],
  ])('accepts %s', async (_label, timestamp) => {
    const body = batch([event(1)]);
    const nonce = 'nonce-0123456789abcdef';
    const signature = computeSignature(
      r.secret,
      signingString({ keyId: r.keyId, timestamp, nonce, body }),
    ).toString('base64url');

    const response = await r.send({
      rawBody: Buffer.from(JSON.stringify(body)),
      headers: {
        [DEVICE_HEADERS.keyId]: r.keyId,
        [DEVICE_HEADERS.timestamp]: String(timestamp),
        [DEVICE_HEADERS.nonce]: nonce,
        [DEVICE_HEADERS.signature]: signature,
      },
    });

    expect(response.results[0]?.status).toBe('accepted');
  });

  it('flags an event whose device clock is beyond the limit, keeping it and its own time', async () => {
    const body = batch([event(1, { deviceTime: '2026-12-07T05:10:00Z' })]);

    const response = await r.send(r.sign(body));

    expect(response.results[0]).toEqual({
      deviceSeq: 1,
      status: 'accepted',
      flags: ['CLOCK_SKEW'],
    });
    expect(r.repository.ingest.get(`${r.deviceId}:1`)).toMatchObject({
      deviceTime: new Date('2026-12-07T05:10:00.000Z'),
      skewSeconds: 600,
      skewFlagged: true,
    });
  });

  it('flags every event of a batch whose send time is beyond the limit', async () => {
    const body = batch([event(1), event(2)], { sentAtDeviceTime: '2026-12-07T09:00:00Z' });

    const response = await r.send(r.sign(body));

    expect(response.results.map((x) => x.flags)).toEqual([['CLOCK_SKEW'], ['CLOCK_SKEW']]);
  });

  it('does not flag skew inside the limit', async () => {
    const response = await r.send(
      r.sign(batch([event(1, { deviceTime: '2026-12-07T04:56:00Z' })])),
    );

    expect(response.results[0]?.flags).toEqual([]);
  });
});

describe('authentication', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });
  const body = batch([event(1)]);

  it('rejects a wrong signature, audits it, and stores nothing', async () => {
    const signed = r.sign(body);
    const headers = { ...signed.headers, [DEVICE_HEADERS.signature]: 'A'.repeat(43) };

    expect(await reject(r.send({ ...signed, headers }))).toBeInstanceOf(DeviceAuthenticationError);

    expect(r.repository.ingest.size).toBe(0);
    expect(r.audit.mock.calls[0]?.[1]).toMatchObject({
      actorType: 'api_key',
      actorId: r.deviceId,
      action: 'attendance_ingest.rejected',
      after: { reason: INGEST_REJECTION_REASONS.badSignature },
    });
  });

  it('refuses a body changed after signing, with the headers unchanged', async () => {
    const signed = r.sign(body);
    const tampered = batch([event(1, { workerRef: 'W-9999' })], { batchId: BATCH });

    const error = await reject(
      r.send({ ...signed, rawBody: Buffer.from(JSON.stringify(tampered)) }),
    );

    expect(error).toBeInstanceOf(DeviceAuthenticationError);
    expect((error as DeviceAuthenticationError).internalReason).toBe(
      INGEST_REJECTION_REASONS.badSignature,
    );
    expect(r.repository.ingest.size).toBe(0);
  });

  it('accepts the same message however it is formatted (the MAC covers the RFC 8785 form)', async () => {
    const signed = r.sign(body);
    const reformatted = JSON.stringify(body, null, 4);
    const reordered = JSON.stringify({
      events: body.events,
      sentAtDeviceTime: body.sentAtDeviceTime,
      batchId: body.batchId,
    });

    for (const text of [reformatted, reordered]) {
      const response = await r.send({ ...signed, rawBody: Buffer.from(text) });
      expect(response.results[0]?.status).toMatch(/accepted|duplicate/);
    }
  });

  it('refuses a signature over another timestamp or nonce', async () => {
    const signed = r.sign(body);
    const variants: Record<string, string>[] = [
      { [DEVICE_HEADERS.timestamp]: String(Number(signed.headers[DEVICE_HEADERS.timestamp]) + 1) },
      { [DEVICE_HEADERS.nonce]: 'nonce-aaaaaaaaaaaaaaaa' },
    ];

    for (const change of variants) {
      const error = await reject(r.send({ ...signed, headers: { ...signed.headers, ...change } }));
      expect(error).toBeInstanceOf(DeviceAuthenticationError);
    }
  });

  it('refuses a signature made with another device secret', async () => {
    const other = await rig();
    const stranger = other.sign(body);

    const error = await reject(
      r.send({ ...stranger, headers: { ...stranger.headers, [DEVICE_HEADERS.keyId]: r.keyId } }),
    );

    expect(error).toBeInstanceOf(DeviceAuthenticationError);
  });

  it('gives no oracle: missing headers, an unknown tenant, an unknown device and a bad signature all answer alike', async () => {
    const signed = r.sign(body);
    const unknownTenant = formatDeviceKeyId(
      '99999999-9999-4999-8999-999999999999',
      PROJECT,
      r.deviceId,
    );
    const unknownProject = formatDeviceKeyId(
      TENANT,
      'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2',
      r.deviceId,
    );
    const unknownDevice = formatDeviceKeyId(
      TENANT,
      PROJECT,
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    );
    const cases: Signed[] = [
      { ...signed, headers: {} },
      { ...signed, headers: { ...signed.headers, [DEVICE_HEADERS.keyId]: unknownTenant } },
      { ...signed, headers: { ...signed.headers, [DEVICE_HEADERS.keyId]: unknownDevice } },
      { ...signed, headers: { ...signed.headers, [DEVICE_HEADERS.keyId]: unknownProject } },
      { ...signed, headers: { ...signed.headers, [DEVICE_HEADERS.keyId]: 'pmd1.not-a-uuid.x' } },
      { ...signed, headers: { ...signed.headers, [DEVICE_HEADERS.signature]: 'A'.repeat(43) } },
    ];

    for (const request of cases) {
      const error = await reject(r.send(request));
      expect(error).toBeInstanceOf(DeviceAuthenticationError);
      expect((error as DeviceAuthenticationError).message).toBe(
        'The device could not be authenticated.',
      );
      expect((error as DeviceAuthenticationError).status).toBe(401);
    }
  });

  it('refuses a device whose credential class cannot ingest yet', async () => {
    const webOnly = await rig({ credentialClass: 'managed_web', approve: false });

    expect(await reject(webOnly.send(webOnly.sign(body)))).toBeInstanceOf(
      DeviceAuthenticationError,
    );
  });

  it('caps the rejected-ingest audit events per device', async () => {
    for (let index = 0; index < 15; index += 1) {
      const signed = r.sign(body);
      await reject(
        r.send({
          ...signed,
          headers: { ...signed.headers, [DEVICE_HEADERS.signature]: 'A'.repeat(43) },
        }),
      );
    }

    expect(r.audit).toHaveBeenCalledTimes(10);
  });
});

describe('one strict parse of the raw bytes', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });
  const text = (events: string) =>
    `{"batchId":"${BATCH}","sentAtDeviceTime":"2026-12-07T05:00:00Z","events":[${events}]}`;
  const ev = (extra = '') =>
    `{"deviceSeq":1,"workerRef":"W-1","deviceTime":"2026-12-07T05:00:00Z","direction":"in","verificationMethod":"card"${extra}}`;

  /** A device that signed the bytes it sent: the MAC is valid for the (naively parsed) message. */
  const signedBytes = (raw: string): Signed => {
    const nonce = 'nonce-0123456789abcdef';
    const timestamp = Math.floor(r.clock.ms / 1_000);
    const signature = computeSignature(
      r.secret,
      signingString({ keyId: r.keyId, timestamp, nonce, body: JSON.parse(raw) }),
    ).toString('base64url');
    return {
      rawBody: Buffer.from(raw, 'utf8'),
      headers: {
        [DEVICE_HEADERS.keyId]: r.keyId,
        [DEVICE_HEADERS.timestamp]: String(timestamp),
        [DEVICE_HEADERS.nonce]: nonce,
        [DEVICE_HEADERS.signature]: signature,
      },
    };
  };

  it.each([
    ['a duplicate direction inside an event', text(ev(',"direction":"out"'))],
    [
      'a duplicate member at the top level',
      text(ev()).replace('"events"', '"batchId":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","events"'),
    ],
    [
      'a deviceSeq beyond 2^53 (it would silently round)',
      text(ev()).replace('"deviceSeq":1', '"deviceSeq":9007199254740993'),
    ],
    ['a lone surrogate in a worker reference', text(ev()).replace('"W-1"', '"W-\\ud83d"')],
  ])('answers the generic 401 for %s, and applies nothing', async (_label, raw) => {
    const error = await reject(r.send(signedBytes(raw)));

    expect(error).toBeInstanceOf(DeviceAuthenticationError);
    expect((error as DeviceAuthenticationError).internalReason).toBe('body');
    expect(r.repository.ingest.size).toBe(0);
  });

  it('answers the generic 401 for invalid UTF-8 and for a body that is not JSON', async () => {
    const signed = r.sign(batch([event(1)]));

    for (const rawBody of [
      Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]),
      Buffer.from('nope'),
    ]) {
      expect(await reject(r.send({ ...signed, rawBody }))).toBeInstanceOf(
        DeviceAuthenticationError,
      );
    }
  });
});

describe('device state and routes', () => {
  const body = batch([event(1)]);

  it('refuses a device that was never approved with 403 and an audit event', async () => {
    const r = await rig({ approve: false });

    expect(await reject(r.send(r.sign(body)))).toBeInstanceOf(DeviceInactiveError);
    expect(r.repository.ingest.size).toBe(0);
    expect(r.audit.mock.calls[0]?.[1]).toMatchObject({
      after: { reason: INGEST_REJECTION_REASONS.deviceNotActive, deviceStatus: 'pending' },
    });
  });

  it('refuses a suspended device', async () => {
    const r = await rig();
    await r.registry.suspend(APPROVER, PROJECT, r.deviceId, 2, 'investigation');

    expect(await reject(r.send(r.sign(body)))).toBeInstanceOf(DeviceInactiveError);
  });

  it('refuses a revoked device on the normal route with DEVICE_REVOKED', async () => {
    const r = await rig();
    await r.registry.revoke(APPROVER, PROJECT, r.deviceId, 2, 'decommissioned');

    const error = await reject(r.send(r.sign(body)));

    expect(error).toBeInstanceOf(DeviceRevokedError);
    expect((error as DeviceRevokedError).code).toBe('DEVICE_REVOKED');
    expect(r.repository.ingest.size).toBe(0);
  });

  it('takes a device revoked as lost or stolen on no route at all: its secret is retired', async () => {
    const r = await rig();
    await r.registry.revoke(APPROVER, PROJECT, r.deviceId, 2, 'stolen');

    expect(await reject(r.send(r.sign(body), 'quarantine'))).toBeInstanceOf(
      DeviceAuthenticationError,
    );
    expect(r.repository.ingest.size).toBe(0);
  });

  it('takes a decommissioned device on the quarantine route: stored, marked quarantined', async () => {
    const r = await rig();
    await r.registry.revoke(APPROVER, PROJECT, r.deviceId, 2, 'decommissioned');

    const response = await r.send(r.sign(body), 'quarantine');

    expect(response.results[0]?.status).toBe('accepted');
    expect(r.repository.ingest.get(`${r.deviceId}:1`)?.quarantined).toBe(true);
  });

  it('refuses the quarantine route to a device in good standing', async () => {
    const r = await rig();

    expect(await reject(r.send(r.sign(body), 'quarantine'))).toBeInstanceOf(DeviceInactiveError);
    expect(r.repository.ingest.size).toBe(0);
  });
});

describe('rate limits', () => {
  const body = batch([event(1)]);

  it('limits one device per minute with Retry-After seconds', async () => {
    const r = await rig({ ratePerMinute: 2 });
    for (let seq = 1; seq <= 2; seq += 1) {
      await r.send(r.sign(batch([event(seq)])));
    }

    const error = await reject(r.send(r.sign(batch([event(3)]))));

    expect(error).toBeInstanceOf(IngestRateLimitedError);
    expect((error as IngestRateLimitedError).retryAfterSeconds).toBeGreaterThan(0);
    expect(r.repository.ingest.size).toBe(2);
  });

  it('lets a stranger flooding a known device id use up only their own bucket', async () => {
    const r = await rig({ preAuthPerMinute: 3 });
    const forged = r.sign(body);
    const headers = { ...forged.headers, [DEVICE_HEADERS.signature]: 'A'.repeat(43) };

    const attempts: unknown[] = [];
    for (let index = 0; index < 6; index += 1) {
      attempts.push(await reject(r.send({ ...forged, headers }, 'ingest', '198.51.100.99')));
    }
    const real = await r.send(r.sign(body), 'ingest', ADDRESS);

    expect(attempts.filter((error) => error instanceof IngestRateLimitedError)).toHaveLength(3);
    expect(real.results[0]?.status).toBe('accepted');
  });

  it('caps one address across many device ids, and groups IPv6 by /64', async () => {
    const r = await rig({ perAddressPerMinute: 2 });
    const signed = r.sign(body);
    const noise = {
      ...signed.headers,
      [DEVICE_HEADERS.keyId]: formatDeviceKeyId(
        TENANT,
        PROJECT,
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      ),
    };

    const outcomes: unknown[] = [];
    for (let index = 0; index < 4; index += 1) {
      outcomes.push(
        await reject(
          r.send({ ...signed, headers: noise }, 'ingest', `2001:db8:1:2::${String(index)}`),
        ),
      );
    }

    expect(outcomes.filter((error) => error instanceof IngestRateLimitedError)).toHaveLength(2);
    expect(addressBucket('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2');
    // One spelling per address: compressed, zero-padded and upper-case forms share a bucket.
    expect(addressBucket('2001:db8::1')).toBe('2001:db8:0:0');
    expect(addressBucket('2001:0db8:0000:0000:0000:0000:0000:0001')).toBe('2001:db8:0:0');
    expect(addressBucket('2001:DB8:0:0:ffff::1')).toBe('2001:db8:0:0');
    expect(addressBucket('fe80::1%eth0')).toBe('fe80:0:0:0');
    expect(addressBucket('::1')).toBe('0:0:0:0');
    expect(addressBucket('not-an-address')).toBe('not-an-address');
    expect(addressBucket('203.0.113.7')).toBe('203.0.113.7');
    expect(addressBucket('::ffff:203.0.113.7')).toBe('::ffff:203.0.113.7');
  });
});

describe('payload rules', () => {
  let r: Rig;
  beforeEach(async () => {
    r = await rig();
  });

  it.each([
    ['a biometric template', { ...event(1), template: 'AAAA' }],
    ['an image', { ...event(1), photo: 'data:image/png;base64,AAAA' }],
    ['a worker name', { ...event(1), workerName: 'Someone' }],
  ])('refuses a signed event that carries %s, and stores nothing', async (_label, bad) => {
    const error = await reject(r.send(r.sign(batch([bad]))));

    expect(error).toBeInstanceOf(AttendanceDeviceError);
    expect((error as AttendanceDeviceError).status).toBe(400);
    expect(r.repository.ingest.size).toBe(0);
  });

  it('refuses a batch above the configured size and duplicate sequence numbers', async () => {
    const duplicate = batch([event(1), event(1)]);
    expect(await reject(r.send(r.sign(duplicate)))).toBeInstanceOf(AttendanceDeviceError);

    const big = batch(Array.from({ length: 101 }, (_unused, i) => event(i + 1)));
    expect(await reject(r.send(r.sign(big)))).toBeInstanceOf(AttendanceDeviceError);
    expect(r.repository.ingest.size).toBe(0);
  });

  it('rolls the whole batch back when the schema refuses it (400, nothing applied)', async () => {
    const body = batch([event(1), event(2, { direction: 'sideways' })]);

    expect(await reject(r.send(r.sign(body)))).toBeInstanceOf(AttendanceDeviceError);
    expect(r.repository.ingest.size).toBe(0);
  });
});
