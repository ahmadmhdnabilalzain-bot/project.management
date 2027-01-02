import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  DeviceAuthenticationError,
  IngestRateLimitedError,
} from '../src/modules/attendance-devices/attendance-device.errors.js';
import type { DeviceCaller } from '../src/modules/attendance-devices/attendance-device.model.js';
import { DrizzleAttendanceDeviceRepository } from '../src/modules/attendance-devices/attendance-device.repository.js';
import { AttendanceDeviceService } from '../src/modules/attendance-devices/attendance-device.service.js';
import { AttendanceIngestService } from '../src/modules/attendance-devices/attendance-ingest.service.js';
import {
  DEVICE_HEADERS,
  computeSignature,
  signingString,
} from '../src/modules/attendance-devices/ingest-signature.js';
import { FixedWindowRateLimiter } from '../src/modules/attendance-devices/replay-guards.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { AesGcmSecretSealer } from '../src/platform/crypto/secret-sealer.js';
import { systemClock } from '../src/platform/events/clock.js';
import {
  ACTOR,
  PROJECT_A1,
  TENANT_A,
  createNode,
  ctxA,
  provisionProjectStructureFixture,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

/** Signed ingest against real PostgreSQL: column ranges and joins the in-memory fake cannot show. */
const ORG = 'a0a0a0a0-0a0a-40a0-80a0-a0a0a0a0a0a0';
const APPROVER = 'a9a9a9a9-a9a9-49a9-89a9-a9a9a9a9a9a9';
const ENROLLER_CALLER: DeviceCaller = { tenantId: TENANT_A, userId: ACTOR, orgId: ORG };
const APPROVER_CALLER: DeviceCaller = { ...ENROLLER_CALLER, userId: APPROVER };

let fixture: ProjectStructureFixture;
let devices: AttendanceDeviceService;
let ingest: AttendanceIngestService;
let ingestWithDeviceBudget: (perMinute: number) => AttendanceIngestService;
let location: string;
let counter = 0;
const id = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  const database = fixture.database;
  await fixture.adminExec(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Org A', '{main_contractor}')`,
    [ORG, TENANT_A],
  );
  await fixture.adminExec(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Approver A')`,
    [APPROVER, TENANT_A],
  );
  location = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'GATE')).id;

  const quiet = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const repository = new DrizzleAttendanceDeviceRepository();
  const audit = new AuditWriter();
  const sealer = new AesGcmSecretSealer(new Map([['v1', randomBytes(32)]]), 'v1');
  devices = new AttendanceDeviceService(database, repository, audit, sealer, systemClock, quiet);
  const unlimited = () => new FixedWindowRateLimiter(systemClock, 10_000);
  const build = (perDevice: FixedWindowRateLimiter) =>
    new AttendanceIngestService(
      database,
      repository,
      audit,
      sealer,
      systemClock,
      { skewLimitSeconds: 300, maxEventsPerBatch: 100 },
      {
        perAddress: unlimited(),
        beforeAuth: unlimited(),
        perDevice,
        auditThrottle: unlimited(),
      },
      quiet,
    );
  ingest = build(unlimited());
  ingestWithDeviceBudget = (perMinute) => build(new FixedWindowRateLimiter(systemClock, perMinute));
});

afterAll(async () => {
  await fixture.postgres.stop();
});

async function activeDevice() {
  const enrolled = await devices.enrol(ENROLLER_CALLER, PROJECT_A1, {
    clientId: id(),
    name: 'Gate turnstile',
    kind: 'turnstile',
    locationId: location,
    mode: 'unattended',
    credentialClass: 'vendor_hmac',
  });
  await devices.approve(APPROVER_CALLER, PROJECT_A1, enrolled.device.id, 1);
  return {
    id: enrolled.device.id,
    keyId: enrolled.credential?.keyId ?? '',
    secret: Buffer.from(enrolled.credential?.secret ?? '', 'base64url'),
  };
}

function post(device: Awaited<ReturnType<typeof activeDevice>>, events: unknown[]) {
  const body = { batchId: id(), sentAtDeviceTime: new Date().toISOString(), events };
  const timestamp = Math.floor(Date.now() / 1_000);
  const nonce = randomBytes(18).toString('base64url');
  const signature = computeSignature(
    device.secret,
    signingString({ keyId: device.keyId, timestamp, nonce, body }),
  ).toString('base64url');
  return ingest.ingest({
    route: 'ingest',
    sourceAddress: '203.0.113.7',
    rawBody: Buffer.from(JSON.stringify(body), 'utf8'),
    headers: {
      [DEVICE_HEADERS.keyId]: device.keyId,
      [DEVICE_HEADERS.timestamp]: String(timestamp),
      [DEVICE_HEADERS.nonce]: nonce,
      [DEVICE_HEADERS.signature]: signature,
    },
  });
}

const event = (deviceSeq: number, deviceTime: string) => ({
  deviceSeq,
  workerRef: 'W-1001',
  deviceTime,
  direction: 'in',
  verificationMethod: 'card',
});

describe('a device with a broken clock, against the real database', () => {
  it('stores every representable event beside a good one and rejects only the other', async () => {
    const device = await activeDevice();

    const response = await post(device, [
      event(1, new Date().toISOString()),
      event(2, '2000-01-01T00:00:00Z'),
      event(3, '2099-01-01T00:00:00Z'),
      event(4, '9999-12-31T23:59:59Z'),
      event(5, '0000-01-01T00:00:00Z'),
      event(6, '1999-12-31T23:59:59Z'),
    ]);

    expect(response.results.map((result) => result.status)).toEqual([
      'accepted',
      'accepted',
      'accepted',
      'accepted',
      'rejected',
      'rejected',
    ]);
    const { rows } = await fixture.postgres.adminPool.query<{
      device_seq: string;
      skew_seconds: number;
      device_time: Date;
    }>(
      `select device_seq, skew_seconds, device_time from attendance_ingest where device_id = $1 order by device_seq`,
      [device.id],
    );
    expect(rows.map((row) => Number(row.device_seq))).toEqual([1, 2, 3, 4]);
    expect(rows[2]?.device_time.toISOString()).toBe('2099-01-01T00:00:00.000Z');
    expect(rows[3]?.device_time.toISOString()).toBe('9999-12-31T23:59:59.000Z');
  });
});

describe('a known device without an active credential, against the real database', () => {
  it('gets the generic 401 and leaves an audit event with its id', async () => {
    const device = await activeDevice();
    await devices.revoke(APPROVER_CALLER, PROJECT_A1, device.id, 2, 'stolen');

    await expect(post(device, [event(1, new Date().toISOString())])).rejects.toBeInstanceOf(
      DeviceAuthenticationError,
    );

    // `audit_event` stores a hash of `after`, so the reason itself is asserted in the unit test.
    const { rows } = await fixture.postgres.adminPool.query<{ n: string }>(
      `select count(*) as n from audit_event where record_id = $1 and action = 'attendance_ingest.rejected'`,
      [device.id],
    );
    expect(rows).toEqual([{ n: '1' }]);
  });
});

const signed = (
  device: Awaited<ReturnType<typeof activeDevice>>,
  body: unknown,
  timestamp = Math.floor(Date.now() / 1_000),
) => {
  const nonce = randomBytes(18).toString('base64url');
  const signature = computeSignature(
    device.secret,
    signingString({ keyId: device.keyId, timestamp, nonce, body }),
  ).toString('base64url');
  return {
    sourceAddress: '203.0.113.7',
    rawBody: Buffer.from(JSON.stringify(body), 'utf8'),
    headers: {
      [DEVICE_HEADERS.keyId]: device.keyId,
      [DEVICE_HEADERS.timestamp]: String(timestamp),
      [DEVICE_HEADERS.nonce]: nonce,
      [DEVICE_HEADERS.signature]: signature,
    },
  };
};

const beatBody = (pendingEvents = 0) => ({
  sentAtDeviceTime: new Date().toISOString(),
  pendingEvents,
});

const heardFrom = async (deviceId: string): Promise<Date | null> => {
  const { rows } = await fixture.postgres.adminPool.query<{ at: Date | null }>(
    'select last_received_at as at from attendance_devices where id = $1',
    [deviceId],
  );
  return rows[0]?.at ?? null;
};

describe('a gate nobody passes', () => {
  it('is heard from once it says it holds nothing, and learns its last sequence', async () => {
    const device = await activeDevice();
    await post(device, [event(7, new Date().toISOString())]);
    const before = await heardFrom(device.id);
    // Signed times are whole seconds.
    await new Promise((later) => setTimeout(later, 1_100));

    const answer = await ingest.heartbeat(signed(device, beatBody()));

    expect(answer).toMatchObject({ lastSeq: 7, upToDate: true });
    expect((await heardFrom(device.id))?.getTime()).toBeGreaterThan(before?.getTime() ?? 0);
  });

  it('is not set back by a heartbeat signed before its last upload', async () => {
    const device = await activeDevice();
    await post(device, [event(1, new Date().toISOString())]);
    const uploaded = await heardFrom(device.id);
    const minutesAgo = Math.floor(Date.now() / 1_000) - 180;

    // Late on a slow line, and still inside the window a heartbeat is taken in.
    const answer = await ingest.heartbeat(signed(device, beatBody(), minutesAgo));

    expect(answer.upToDate).toBe(true);
    expect(await heardFrom(device.id)).toEqual(uploaded);
  });

  it('stays unheard while it still holds swipes the server has not got', async () => {
    const device = await activeDevice();

    const answer = await ingest.heartbeat(signed(device, beatBody(3)));

    expect(answer.upToDate).toBe(false);
    expect(await heardFrom(device.id)).toBeNull();
  });

  it('is not revived by a captured heartbeat played again later', async () => {
    const device = await activeDevice();
    const anHourAgo = Math.floor(Date.now() / 1_000) - 3_600;

    await expect(ingest.heartbeat(signed(device, beatBody(), anHourAgo))).rejects.toThrow(
      DeviceAuthenticationError,
    );
    expect(await heardFrom(device.id)).toBeNull();
  });

  it('refuses a wrong signature, a batch sent as a heartbeat and a revoked gate', async () => {
    const device = await activeDevice();
    const forged = signed({ ...device, secret: randomBytes(32) }, beatBody());

    await expect(ingest.heartbeat(forged)).rejects.toThrow(DeviceAuthenticationError);
    await expect(ingest.heartbeat(signed(device, { batchId: id(), events: [] }))).rejects.toThrow(
      'heartbeat schema',
    );
    await devices.revoke(APPROVER_CALLER, PROJECT_A1, device.id, 2, 'decommissioned');
    await expect(ingest.heartbeat(signed(device, beatBody()))).rejects.toThrow();
    expect(await heardFrom(device.id)).toBeNull();
  });
});

describe('a captured heartbeat', () => {
  const secondsAgo = (seconds: number) => Math.floor(Date.now() / 1_000) - seconds;

  it('is heard once, at the time it was signed, however often it is sent', async () => {
    const device = await activeDevice();
    const captured = signed(device, beatBody(), secondsAgo(200));

    const first = await ingest.heartbeat(captured);
    const heard = await heardFrom(device.id);
    const again = await ingest.heartbeat(captured);

    expect(again).toEqual(first);
    expect(await heardFrom(device.id)).toEqual(heard);
    expect(heard?.getTime()).toBe(Number(captured.headers[DEVICE_HEADERS.timestamp]) * 1_000);
  });

  it('never spends the budget the gate’s swipes are sent within', async () => {
    const device = await activeDevice();
    const limited = ingestWithDeviceBudget(1);
    const captured = signed(device, beatBody());

    for (let sent = 0; sent < 20; sent += 1) {
      await limited.heartbeat(captured);
    }
    await expect(limited.heartbeat(signed(device, beatBody(), secondsAgo(3_600)))).rejects.toThrow(
      DeviceAuthenticationError,
    );

    await expect(
      limited.ingest({
        route: 'ingest',
        ...signed(device, {
          batchId: id(),
          sentAtDeviceTime: new Date().toISOString(),
          events: [event(1, new Date().toISOString())],
        }),
      }),
    ).resolves.toMatchObject({ results: [{ deviceSeq: 1 }] });
  });

  it('is limited when a device sends far more heartbeats than a gate does', async () => {
    const device = await activeDevice();
    const send = async () => {
      for (let sent = 0; sent < 7; sent += 1) {
        await ingest.heartbeat(signed(device, beatBody()));
      }
    };

    await expect(send()).rejects.toThrow(IngestRateLimitedError);
  });
});
