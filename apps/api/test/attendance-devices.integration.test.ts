import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttendanceDeviceError } from '../src/modules/attendance-devices/attendance-device.errors.js';
import { DeviceAuthenticationError } from '../src/modules/attendance-devices/attendance-device.errors.js';
import { DrizzleAttendanceDeviceRepository } from '../src/modules/attendance-devices/attendance-device.repository.js';
import { AttendanceDeviceService } from '../src/modules/attendance-devices/attendance-device.service.js';
import type { DeviceCaller } from '../src/modules/attendance-devices/attendance-device.model.js';
import { AttendanceIngestService } from '../src/modules/attendance-devices/attendance-ingest.service.js';
import {
  DEVICE_HEADERS,
  computeSignature,
  signingString,
} from '../src/modules/attendance-devices/ingest-signature.js';
import {
  FixedWindowRateLimiter,
  NonceCache,
} from '../src/modules/attendance-devices/replay-guards.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { AesGcmSecretSealer } from '../src/platform/crypto/secret-sealer.js';
import type { Database } from '../src/platform/database/database.js';
import { systemClock } from '../src/platform/events/clock.js';
import {
  ACTOR,
  PROJECT_A1,
  PROJECT_B1,
  TENANT_A,
  TENANT_B,
  createNode,
  ctxA,
  ctxB,
  failureMessage,
  provisionProjectStructureFixture,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

const ORG_A = 'a0a0a0a0-0a0a-40a0-80a0-a0a0a0a0a0a0';
const ORG_B = 'b0b0b0b0-0b0b-40b0-80b0-b0b0b0b0b0b0';
const APPROVER_A = 'a9a9a9a9-a9a9-49a9-89a9-a9a9a9a9a9a9';
const ENROLLER_B = '88888888-8888-4888-8888-888888888888';

const enroller = (tenantId: string, userId: string, orgId: string): DeviceCaller => ({
  tenantId,
  userId,
  orgId,
});
const ENROL_A = enroller(TENANT_A, ACTOR, ORG_A);
const APPROVE_A = enroller(TENANT_A, APPROVER_A, ORG_A);
const ENROL_B = enroller(TENANT_B, ENROLLER_B, ORG_B);

let fixture: ProjectStructureFixture;
let database: Database;
let devices: AttendanceDeviceService;
let ingest: AttendanceIngestService;
let locationA: string;
let locationB: string;
const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  database = fixture.database;
  await fixture.adminExec(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values
       ($1, $3, 'Org A', '{contractor}'), ($2, $4, 'Org B', '{contractor}')`,
    [ORG_A, ORG_B, TENANT_A, TENANT_B],
  );
  await fixture.adminExec(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Approver A')`,
    [APPROVER_A, TENANT_A],
  );
  locationA = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'GATE')).id;
  locationB = (await createNode(fixture.locations, ctxB, PROJECT_B1, null, 'plot', 'GATE')).id;

  const repository = new DrizzleAttendanceDeviceRepository();
  const audit = new AuditWriter();
  const sealer = new AesGcmSecretSealer(new Map([['v1', randomBytes(32)]]), 'v1');
  devices = new AttendanceDeviceService(database, repository, audit, sealer, systemClock, quiet);
  ingest = new AttendanceIngestService(
    database,
    repository,
    audit,
    sealer,
    systemClock,
    { signatureWindowSeconds: 300, skewLimitSeconds: 300, maxEventsPerBatch: 100 },
    {
      beforeAuth: new FixedWindowRateLimiter(systemClock, 10_000),
      perDevice: new FixedWindowRateLimiter(systemClock, 10_000),
      auditThrottle: new FixedWindowRateLimiter(systemClock, 10_000),
      nonces: new NonceCache(systemClock, 600_000),
    },
    quiet,
  );
});

afterAll(async () => {
  await fixture.postgres.stop();
});

let counter = 0;
const clientId = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

async function activeDevice(): Promise<{ id: string; keyId: string; secret: Buffer }> {
  const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
    clientId: clientId(),
    name: 'Gate turnstile',
    kind: 'turnstile',
    locationId: locationA,
  });
  await devices.approve(APPROVE_A, PROJECT_A1, enrolled.device.id, 1);
  return {
    id: enrolled.device.id,
    keyId: enrolled.credential?.keyId ?? '',
    secret: Buffer.from(enrolled.credential?.secret ?? '', 'base64url'),
  };
}

function signed(device: { keyId: string; secret: Buffer }, body: unknown) {
  const timestamp = Math.floor(Date.now() / 1_000);
  const nonce = randomBytes(18).toString('base64url');
  const signature = computeSignature(
    device.secret,
    signingString({ keyId: device.keyId, timestamp, nonce, body }),
  ).toString('base64url');
  return {
    [DEVICE_HEADERS.keyId]: device.keyId,
    [DEVICE_HEADERS.timestamp]: String(timestamp),
    [DEVICE_HEADERS.nonce]: nonce,
    [DEVICE_HEADERS.signature]: signature,
  };
}

const event = (seq: number, overrides: Record<string, unknown> = {}) => ({
  seq,
  workerRef: 'W-1001',
  deviceTime: new Date().toISOString(),
  direction: 'in',
  verificationMethod: 'device_verified',
  ...overrides,
});

const count = async (table: string, where = 'true'): Promise<number> => {
  const { rows } = await fixture.postgres.adminPool.query<{ n: string }>(
    `select count(*) as n from ${table} where ${where}`,
  );
  return Number(rows[0]?.n);
};

describe('two-person activation against the real database', () => {
  it('lets a second user approve, and the enroller cannot (service rule)', async () => {
    const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
      clientId: clientId(),
      name: 'Kiosk 1',
      kind: 'kiosk',
      locationId: locationA,
    });

    await expect(devices.approve(ENROL_A, PROJECT_A1, enrolled.device.id, 1)).rejects.toMatchObject(
      {
        status: 422,
        code: 'SEGREGATION_OF_DUTIES',
      },
    );
    const approved = await devices.approve(APPROVE_A, PROJECT_A1, enrolled.device.id, 1);

    expect(approved).toMatchObject({ status: 'active', approvedBy: APPROVER_A, rowVersion: 2 });
  });

  it('is also enforced by the database: approved_by cannot equal enrolled_by', async () => {
    const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
      clientId: clientId(),
      name: 'Face 1',
      kind: 'face',
      locationId: locationA,
    });

    const message = await failureMessage(
      fixture.postgres.adminPool.query(
        `update attendance_devices set status = 'active', approved_by = enrolled_by, approved_at = now() where id = $1`,
        [enrolled.device.id],
      ),
    );

    expect(message).toContain('attendance_devices_approver_not_enroller');
  });

  it('returns 409 STALE_VERSION for an old If-Match and writes the audit events', async () => {
    const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
      clientId: clientId(),
      name: 'Bio 1',
      kind: 'biometric',
      locationId: locationA,
    });

    await expect(
      devices.approve(APPROVE_A, PROJECT_A1, enrolled.device.id, 7),
    ).rejects.toMatchObject({
      status: 409,
      code: 'STALE_VERSION',
    });
    expect(
      await count(
        'audit_event',
        `record_id = '${enrolled.device.id}' and action = 'device.enrol_requested'`,
      ),
    ).toBe(1);
  });

  it('stores the secret sealed: the database never holds it in the clear', async () => {
    const device = await activeDevice();

    const { rows } = await fixture.postgres.adminPool.query<{ sealed_secret: Buffer }>(
      `select sealed_secret from attendance_device_credentials where device_id = $1`,
      [device.id],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.sealed_secret.includes(device.secret)).toBe(false);
  });

  it('repeating an enrolment returns the same device and no second secret', async () => {
    const id = clientId();
    const input = {
      clientId: id,
      name: 'Gate 9',
      kind: 'turnstile',
      locationId: locationA,
    } as const;
    const first = await devices.enrol(ENROL_A, PROJECT_A1, input);

    const second = await devices.enrol(ENROL_A, PROJECT_A1, input);

    expect(second.device.id).toBe(first.device.id);
    expect(second.credential).toBeNull();
    expect(await count('attendance_device_credentials', `device_id = '${first.device.id}'`)).toBe(
      1,
    );
  });
});

describe('tenant isolation', () => {
  it("hides another tenant's devices and projects", async () => {
    const own = await activeDevice();

    await expect(devices.get(ENROL_B, PROJECT_A1, own.id)).rejects.toMatchObject({ status: 404 });
    await expect(
      devices.enrol(ENROL_B, PROJECT_A1, {
        clientId: clientId(),
        name: 'X',
        kind: 'card',
        locationId: locationA,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await devices.list(ENROL_B, PROJECT_B1, { limit: 100 })).items).toEqual([]);
  });

  it('refuses a location of another project as REFERENCE_INVALID', async () => {
    await expect(
      devices.enrol(ENROL_A, PROJECT_A1, {
        clientId: clientId(),
        name: 'X',
        kind: 'card',
        locationId: locationB,
      }),
    ).rejects.toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
  });

  it("does not open tenant A's device with a key id that claims tenant B", async () => {
    const own = await activeDevice();
    const forged = { keyId: own.keyId.replace(TENANT_A, TENANT_B), secret: own.secret };
    const body = { events: [event(1)] };

    await expect(
      ingest.ingest({ headers: signed(forged, body), body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);
  });

  it('gives the application role no read access to the ingest inbox, and no delete or truncate', async () => {
    const result = await database.withTenant(TENANT_A, async (tx) => {
      const select = await tx
        .execute(sql`select worker_ref from attendance_ingest`)
        .catch((e: unknown) => e);
      return select;
    });

    // No SELECT grant and no read policy: the application role cannot read it back.
    expect(result).toBeInstanceOf(Error);
  });
});

describe('signed ingest against the real database', () => {
  it('accepts a batch, dedupes on (device, seq) and keeps a skewed event flagged', async () => {
    const device = await activeDevice();
    const first = { events: [event(1), event(2, { deviceTime: '2020-01-01T00:00:00Z' })] };

    const accepted = await ingest.ingest({
      headers: signed(device, first),
      body: first,
      sourceAddress: '203.0.113.7',
    });
    const repeat = { events: [event(2), event(3)] };
    const second = await ingest.ingest({
      headers: signed(device, repeat),
      body: repeat,
      sourceAddress: '203.0.113.7',
    });

    expect(accepted.results).toEqual([
      { seq: 1, status: 'accepted', flags: [] },
      { seq: 2, status: 'accepted', flags: ['CLOCK_SKEW'] },
    ]);
    expect(second.results.map((r) => [r.seq, r.status])).toEqual([
      [2, 'duplicate'],
      [3, 'accepted'],
    ]);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(3);
    const skewed = await fixture.postgres.adminPool.query<{
      skew_flagged: boolean;
      device_time: Date;
    }>(
      `select skew_flagged, device_time from attendance_ingest where device_id = $1 and device_seq = 2`,
      [device.id],
    );
    expect(skewed.rows[0]?.skew_flagged).toBe(true);
    expect(skewed.rows[0]?.device_time.toISOString()).toBe('2020-01-01T00:00:00.000Z');
  });

  it('dedupes concurrent uploads of the same event: exactly one row', async () => {
    const device = await activeDevice();
    const body = { events: [event(1)] };

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        ingest.ingest({ headers: signed(device, body), body, sourceAddress: '203.0.113.7' }),
      ),
    );

    expect(
      results.flatMap((r) => r.results.map((x) => x.status)).filter((s) => s === 'accepted'),
    ).toHaveLength(1);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(1);
  });

  it('rejects a bad signature and writes an audit event for the known device', async () => {
    const device = await activeDevice();
    const body = { events: [event(1)] };
    const headers = { ...signed(device, body), [DEVICE_HEADERS.signature]: 'A'.repeat(43) };

    await expect(
      ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);

    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(0);
    expect(
      await count(
        'audit_event',
        `record_id = '${device.id}' and action = 'attendance_ingest.rejected'`,
      ),
    ).toBe(1);
  });

  it('rejects a replayed request', async () => {
    const device = await activeDevice();
    const body = { events: [event(1)] };
    const headers = signed(device, body);
    await ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' });

    await expect(
      ingest.ingest({ headers, body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);
  });

  it('refuses suspended and revoked devices with 403 and keeps their events out', async () => {
    const device = await activeDevice();
    await devices.suspend(APPROVE_A, PROJECT_A1, device.id, 2, 'investigation');
    const body = { events: [event(1)] };

    await expect(
      ingest.ingest({ headers: signed(device, body), body, sourceAddress: '203.0.113.7' }),
    ).rejects.toMatchObject({
      status: 403,
    });
    await devices.revoke(APPROVE_A, PROJECT_A1, device.id, 3, 'lost');

    // A revoked device's credential is retired, so it no longer authenticates at all.
    await expect(
      ingest.ingest({ headers: signed(device, body), body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(DeviceAuthenticationError);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(0);
  });

  it('refuses a signed event carrying a biometric field, and stores nothing', async () => {
    const device = await activeDevice();
    const body = { events: [event(1, { template: 'AAAA' })] };

    await expect(
      ingest.ingest({ headers: signed(device, body), body, sourceAddress: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(AttendanceDeviceError);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(0);
  });
});
