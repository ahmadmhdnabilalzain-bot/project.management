import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AttendanceDeviceError,
  DeviceAuthenticationError,
  DeviceInactiveError,
  DeviceRevokedError,
} from '../src/modules/attendance-devices/attendance-device.errors.js';
import { DrizzleAttendanceDeviceRepository } from '../src/modules/attendance-devices/attendance-device.repository.js';
import { AttendanceDeviceService } from '../src/modules/attendance-devices/attendance-device.service.js';
import type { DeviceCaller } from '../src/modules/attendance-devices/attendance-device.model.js';
import {
  AttendanceIngestService,
  type IngestRoute,
} from '../src/modules/attendance-devices/attendance-ingest.service.js';
import {
  DEVICE_HEADERS,
  bodyDigest,
  computeSignature,
  signingString,
} from '../src/modules/attendance-devices/ingest-signature.js';
import { FixedWindowRateLimiter } from '../src/modules/attendance-devices/replay-guards.js';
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
    { skewLimitSeconds: 300, maxEventsPerBatch: 100 },
    {
      perAddress: new FixedWindowRateLimiter(systemClock, 10_000),
      beforeAuth: new FixedWindowRateLimiter(systemClock, 10_000),
      perDevice: new FixedWindowRateLimiter(systemClock, 10_000),
      auditThrottle: new FixedWindowRateLimiter(systemClock, 10_000),
    },
    quiet,
  );
});

afterAll(async () => {
  await fixture.postgres.stop();
});

let counter = 0;
const clientId = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
const batchId = (): string => `bbbbbbbb-bbbb-4bbb-8bbb-${String(++counter).padStart(12, '0')}`;

const ENROL_BASE = { mode: 'unattended', credentialClass: 'vendor_hmac' } as const;

interface TestDevice {
  readonly id: string;
  readonly secret: Buffer;
}

async function activeDevice(kind: 'turnstile' | 'card_reader' = 'turnstile'): Promise<TestDevice> {
  const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
    clientId: clientId(),
    name: 'Gate turnstile',
    kind,
    locationId: locationA,
    ...ENROL_BASE,
  });
  await devices.approve(APPROVE_A, PROJECT_A1, enrolled.device.id, 1);
  return {
    id: enrolled.device.id,
    secret: Buffer.from(enrolled.credential?.secret ?? '', 'base64url'),
  };
}

interface Signed {
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly rawBody: Buffer;
}

function signed(device: TestDevice, body: { batchId: string }): Signed {
  const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
  const digest = bodyDigest(rawBody);
  const created = Math.floor(Date.now() / 1_000);
  const nonce = randomBytes(18).toString('base64url');
  const signature = computeSignature(
    device.secret,
    signingString({ deviceId: device.id, batchId: body.batchId, created, nonce, digest }),
  ).toString('base64url');
  return {
    body,
    rawBody,
    headers: {
      [DEVICE_HEADERS.deviceId]: device.id,
      [DEVICE_HEADERS.created]: String(created),
      [DEVICE_HEADERS.nonce]: nonce,
      [DEVICE_HEADERS.contentDigest]: `sha-256=:${digest}:`,
      [DEVICE_HEADERS.signature]: signature,
    },
  };
}

const send = (request: Signed, route: IngestRoute = 'ingest') =>
  ingest.ingest({
    route,
    headers: request.headers,
    body: request.body,
    rawBody: request.rawBody,
    sourceAddress: '203.0.113.7',
  });

const event = (deviceSeq: number, overrides: Record<string, unknown> = {}) => ({
  deviceSeq,
  workerRef: 'W-1001',
  deviceTime: new Date().toISOString(),
  direction: 'in',
  verificationMethod: 'device_verified',
  ...overrides,
});
const batch = (events: unknown[], overrides: Record<string, unknown> = {}) => ({
  batchId: batchId(),
  sentAtDeviceTime: new Date().toISOString(),
  events,
  ...overrides,
});

const count = async (table: string, where = 'true'): Promise<number> => {
  const { rows } = await fixture.postgres.adminPool.query<{ n: string }>(
    `select count(*) as n from ${table} where ${where}`,
  );
  return Number(rows[0]?.n);
};

const outcome = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

describe('two-person activation against the real database', () => {
  it('lets a second user approve, and the enroller cannot (service rule)', async () => {
    const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
      clientId: clientId(),
      name: 'Kiosk 1',
      kind: 'kiosk',
      locationId: locationA,
      ...ENROL_BASE,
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
      ...ENROL_BASE,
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
      ...ENROL_BASE,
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

  it('stores the secret sealed, and the registry row carries the delta columns', async () => {
    const device = await activeDevice('card_reader');

    const { rows } = await fixture.postgres.adminPool.query<{
      sealed_secret: Buffer;
      kind: string;
      mode: string;
      credential_class: string;
      last_seq: string;
      is_simulated: boolean;
      owner_org_id: string;
    }>(
      `select c.sealed_secret, d.kind, d.mode, d.credential_class, d.last_seq, d.is_simulated, d.owner_org_id
       from attendance_device_credentials c join attendance_devices d on d.id = c.device_id
       where d.id = $1`,
      [device.id],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.sealed_secret.includes(device.secret)).toBe(false);
    expect(rows[0]).toMatchObject({
      kind: 'card_reader',
      mode: 'unattended',
      credential_class: 'vendor_hmac',
      last_seq: '0',
      is_simulated: false,
      owner_org_id: ORG_A,
    });
  });

  it('registers a managed_web device without a secret and an enrolment code pair stays null', async () => {
    const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
      clientId: clientId(),
      name: 'Web kiosk',
      kind: 'kiosk',
      locationId: locationA,
      mode: 'attended',
      credentialClass: 'managed_web',
    });

    expect(enrolled.credential).toBeNull();
    expect(
      await count('attendance_device_credentials', `device_id = '${enrolled.device.id}'`),
    ).toBe(0);
  });

  it('refuses an enrolment code hash without its expiry (the pair CHECK)', async () => {
    const device = await activeDevice();

    const message = await failureMessage(
      fixture.postgres.adminPool.query(
        `update attendance_device_credentials set enrolment_code_hash = decode(repeat('ab', 32), 'hex') where device_id = $1`,
        [device.id],
      ),
    );

    expect(message).toContain('attendance_device_credentials_enrolment_code_valid');
  });

  it('repeating an enrolment returns the same device and no second secret', async () => {
    const id = clientId();
    const input = {
      clientId: id,
      name: 'Gate 9',
      kind: 'turnstile',
      locationId: locationA,
      ...ENROL_BASE,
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
        kind: 'card_reader',
        locationId: locationA,
        ...ENROL_BASE,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await devices.list(ENROL_B, PROJECT_B1, { limit: 100 })).items).toEqual([]);
  });

  it('refuses a location of another project as REFERENCE_INVALID', async () => {
    await expect(
      devices.enrol(ENROL_A, PROJECT_A1, {
        clientId: clientId(),
        name: 'X',
        kind: 'card_reader',
        locationId: locationB,
        ...ENROL_BASE,
      }),
    ).rejects.toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
  });

  it("refuses an owner organisation other than the caller's as REFERENCE_INVALID", async () => {
    await expect(
      devices.enrol(ENROL_A, PROJECT_A1, {
        clientId: clientId(),
        name: 'X',
        kind: 'card_reader',
        locationId: locationA,
        ownerOrganisationId: ORG_B,
        ...ENROL_BASE,
      }),
    ).rejects.toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
  });

  it('gives the application role no read of event content, only the key and hash columns', async () => {
    const readContent = await database.withTenant(TENANT_A, async (tx) =>
      tx.execute(sql`select worker_ref from attendance_ingest`).catch((e: unknown) => e),
    );
    const readHashes = await database.withTenant(TENANT_B, async (tx) =>
      tx.execute(sql`select device_id, device_seq, payload_hash from attendance_ingest`),
    );

    expect(readContent).toBeInstanceOf(Error);
    // Tenant B has no devices: the read policy shows nothing of tenant A.
    expect(readHashes.rows).toEqual([]);
  });
});

describe('device resolution definer (attendance_resolve_device)', () => {
  it('resolves a device from its id alone, returning only five fields', async () => {
    const device = await activeDevice();

    const { rows } = await database.client.execute(
      sql`select * from attendance_resolve_device(${device.id}::uuid)`,
    );

    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      'credential_class',
      'credential_id',
      'project_id',
      'status',
      'tenant_id',
    ]);
    expect(rows[0]).toMatchObject({
      tenant_id: TENANT_A,
      project_id: PROJECT_A1,
      credential_class: 'vendor_hmac',
      status: 'active',
    });
  });

  it('returns no row for an unknown device and never the sealed secret', async () => {
    const { rows } = await database.client.execute(
      sql`select * from attendance_resolve_device('dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid)`,
    );

    expect(rows).toEqual([]);
  });

  it('is registered correctly: definer, owned by the NOLOGIN role, pinned search_path, no PUBLIC execute', async () => {
    const { rows } = await fixture.postgres.adminPool.query<{
      owner: string;
      secdef: boolean;
      config: string[] | null;
      acl: string[] | null;
      owner_can_login: boolean;
    }>(
      `select pg_get_userbyid(p.proowner) as owner, p.prosecdef as secdef, p.proconfig as config,
              p.proacl::text[] as acl, r.rolcanlogin as owner_can_login
       from pg_proc p join pg_roles r on r.oid = p.proowner
       where p.proname = 'attendance_resolve_device'`,
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      owner: 'pm_attendance_def',
      secdef: true,
      owner_can_login: false,
    });
    expect(rows[0]?.config).toContain('search_path=pg_catalog, pg_temp');
    const acl = rows[0]?.acl ?? [];
    // Only the owner and the verifier role hold EXECUTE: nothing for PUBLIC (an empty grantee).
    expect(acl.some((entry) => entry.startsWith('='))).toBe(false);
    expect(acl.some((entry) => entry.startsWith('pm_attendance_verifier='))).toBe(true);
  });

  it('cannot be executed by a role outside the verifier role', async () => {
    const admin = fixture.postgres.adminPool;
    await admin.query(`drop role if exists probe_nobody`);
    await admin.query(`create role probe_nobody nologin`);
    const client = await admin.connect();
    try {
      await client.query(`set role probe_nobody`);
      const message = await failureMessage(
        client.query(
          `select * from attendance_resolve_device('dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid)`,
        ),
      );
      expect(message).toContain('permission denied');
    } finally {
      await client.query(`reset role`);
      client.release();
      await admin.query(`drop role probe_nobody`);
    }
  });

  it('gives the definer owner read access to five columns only, never the sealed secret', async () => {
    const admin = fixture.postgres.adminPool;
    const client = await admin.connect();
    try {
      await client.query(`set role pm_attendance_def`);
      const secret = await failureMessage(
        client.query(`select sealed_secret from attendance_device_credentials`),
      );
      const write = await failureMessage(client.query(`update attendance_devices set name = name`));
      expect(secret).toContain('permission denied');
      expect(write).toContain('permission denied');
    } finally {
      await client.query(`reset role`);
      client.release();
    }
  });
});

describe('signed ingest against the real database', () => {
  it('accepts a batch, answers per event, dedupes on (device, seq) and moves last_seq', async () => {
    const device = await activeDevice();
    const first = batch([event(1), event(2, { deviceTime: '2020-01-01T00:00:00Z' })]);
    const accepted = await send(signed(device, first));
    const repeat = batch([event(2, { deviceTime: '2020-01-01T00:00:00Z' }), event(3)]);

    const second = await send(signed(device, repeat));

    expect(accepted.results).toEqual([
      { deviceSeq: 1, status: 'accepted', flags: [] },
      { deviceSeq: 2, status: 'accepted', flags: ['CLOCK_SKEW'] },
    ]);
    expect(second.results.map((r) => [r.deviceSeq, r.status])).toEqual([
      [2, 'duplicate'],
      [3, 'accepted'],
    ]);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(3);
    const row = await fixture.postgres.adminPool.query<{
      skew_flagged: boolean;
      device_time: Date;
      last_seq: string;
      batch_id: string;
      quarantined: boolean;
    }>(
      `select i.skew_flagged, i.device_time, d.last_seq, i.batch_id, i.quarantined
       from attendance_ingest i join attendance_devices d on d.id = i.device_id
       where i.device_id = $1 and i.device_seq = 2`,
      [device.id],
    );
    expect(row.rows[0]?.skew_flagged).toBe(true);
    expect(row.rows[0]?.device_time.toISOString()).toBe('2020-01-01T00:00:00.000Z');
    expect(row.rows[0]?.last_seq).toBe('3');
    expect(row.rows[0]?.quarantined).toBe(false);
  });

  it('rejects a reused sequence number with other content per event, and applies the rest', async () => {
    const device = await activeDevice();
    await send(signed(device, batch([event(1)])));

    const response = await send(
      signed(device, batch([event(1, { workerRef: 'W-9999' }), event(2)])),
    );

    expect(response.results).toEqual([
      { deviceSeq: 1, status: 'rejected', code: 'SEQUENCE_REUSED', flags: [] },
      { deviceSeq: 2, status: 'accepted', flags: [] },
    ]);
    const stored = await fixture.postgres.adminPool.query<{ worker_ref: string }>(
      `select worker_ref from attendance_ingest where device_id = $1 and device_seq = 1`,
      [device.id],
    );
    expect(stored.rows[0]?.worker_ref).toBe('W-1001');
    expect(
      await count(
        'audit_event',
        `record_id = '${device.id}' and action = 'attendance_ingest.sequence_reused'`,
      ),
    ).toBe(1);
  });

  it('serialises concurrent uploads of the same event under the device row lock: exactly one row', async () => {
    const device = await activeDevice();
    const body = batch([event(1)]);

    const results = await Promise.all(Array.from({ length: 8 }, () => send(signed(device, body))));

    const statuses = results.flatMap((r) => r.results.map((x) => x.status));
    expect(statuses.filter((s) => s === 'accepted')).toHaveLength(1);
    expect(statuses.filter((s) => s === 'duplicate')).toHaveLength(7);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(1);
  });

  it('accepts a batch whatever its created time (no time-based rejection)', async () => {
    const device = await activeDevice();
    const body = batch([event(1)]);
    const rawBody = Buffer.from(JSON.stringify(body));
    const digest = bodyDigest(rawBody);
    const created = 1_700_000_000; // years ago
    const nonce = 'nonce-0123456789abcdef';
    const signature = computeSignature(
      device.secret,
      signingString({ deviceId: device.id, batchId: body.batchId, created, nonce, digest }),
    ).toString('base64url');

    const response = await send({
      body,
      rawBody,
      headers: {
        [DEVICE_HEADERS.deviceId]: device.id,
        [DEVICE_HEADERS.created]: String(created),
        [DEVICE_HEADERS.nonce]: nonce,
        [DEVICE_HEADERS.contentDigest]: `sha-256=:${digest}:`,
        [DEVICE_HEADERS.signature]: signature,
      },
    });

    expect(response.results[0]?.status).toBe('accepted');
  });

  it('rejects a bad signature and audits it for the known device', async () => {
    const device = await activeDevice();
    const request = signed(device, batch([event(1)]));
    const headers = { ...request.headers, [DEVICE_HEADERS.signature]: 'A'.repeat(43) };

    expect(await outcome(send({ ...request, headers }))).toBeInstanceOf(DeviceAuthenticationError);

    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(0);
    expect(
      await count(
        'audit_event',
        `record_id = '${device.id}' and action = 'attendance_ingest.rejected'`,
      ),
    ).toBe(1);
  });

  it('refuses a tampered body with an unchanged header', async () => {
    const device = await activeDevice();
    const request = signed(device, batch([event(1)]));
    const tampered = { ...(request.body as object), events: [event(1, { workerRef: 'W-7' })] };

    expect(
      await outcome(
        send({ ...request, body: tampered, rawBody: Buffer.from(JSON.stringify(tampered)) }),
      ),
    ).toBeInstanceOf(DeviceAuthenticationError);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(0);
  });

  it('treats a signed replay as duplicates, not as an error', async () => {
    const device = await activeDevice();
    const request = signed(device, batch([event(1)]));
    await send(request);

    const again = await send(request);

    expect(again.results[0]?.status).toBe('duplicate');
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(1);
  });

  it('keeps a suspended device out, answers DEVICE_REVOKED when revoked, and takes quarantine events', async () => {
    const device = await activeDevice();
    await devices.suspend(APPROVE_A, PROJECT_A1, device.id, 2, 'investigation');
    const body = batch([event(1)]);

    expect(await outcome(send(signed(device, body)))).toBeInstanceOf(DeviceInactiveError);
    await devices.revoke(APPROVE_A, PROJECT_A1, device.id, 3, 'decommissioned');
    expect(await outcome(send(signed(device, body)))).toBeInstanceOf(DeviceRevokedError);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(0);

    const quarantined = await send(signed(device, body), 'quarantine');

    expect(quarantined.results[0]?.status).toBe('accepted');
    expect(await count('attendance_ingest', `device_id = '${device.id}' and quarantined`)).toBe(1);
  });

  it('refuses a signed event carrying a biometric field, and stores nothing', async () => {
    const device = await activeDevice();
    const body = batch([event(1, { template: 'AAAA' })]);

    expect(await outcome(send(signed(device, body)))).toBeInstanceOf(AttendanceDeviceError);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(0);
  });
});
