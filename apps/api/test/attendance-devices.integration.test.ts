import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
  computeSignature,
  signingString,
} from '../src/modules/attendance-devices/ingest-signature.js';
import { FixedWindowRateLimiter } from '../src/modules/attendance-devices/replay-guards.js';
import type { InstantPosition } from '../src/platform/http/cursor/instant-position.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { AesGcmSecretSealer } from '../src/platform/crypto/secret-sealer.js';
import type { Database } from '../src/platform/database/database.js';
import { systemClock } from '../src/platform/events/clock.js';
import {
  ACTOR,
  PROJECT_A1,
  PROJECT_A2,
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
const ORG_A_SUB = 'a5a5a5a5-5a5a-45a5-85a5-a5a5a5a5a5a5';
const SUB_A = enroller(TENANT_A, ACTOR, ORG_A_SUB);
/** The policy half of the visibility rule, open: these tests exercise the SQL and ownership half. */
const ANY = () => true;
/** Enough connections for the concurrent uploads to really overlap. */
const POOL_MAX = 8;

let fixture: ProjectStructureFixture;
let database: Database;
let devices: AttendanceDeviceService;
let ingest: AttendanceIngestService;
let locationA: string;
let locationA2: string;
let locationB: string;
const quiet = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture(POOL_MAX);
  database = fixture.database;
  await fixture.adminExec(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values
       ($1, $3, 'Org A', '{main_contractor}'), ($2, $4, 'Org B', '{main_contractor}')`,
    [ORG_A, ORG_B, TENANT_A, TENANT_B],
  );
  await fixture.adminExec(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Org A sub', '{domestic_subcontractor}')`,
    [ORG_A_SUB, TENANT_A],
  );
  await fixture.adminExec(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, 'main_contractor', 'user', 'active'),
            ($1, $2, $4, 'domestic_subcontractor', 'record_only', 'active')`,
    [TENANT_A, PROJECT_A1, ORG_A, ORG_A_SUB],
  );
  await fixture.adminExec(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Approver A')`,
    [APPROVER_A, TENANT_A],
  );
  locationA = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'GATE')).id;
  locationA2 = (await createNode(fixture.locations, ctxA, PROJECT_A2, null, 'plot', 'GATE')).id;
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
  readonly keyId: string;
  readonly secret: Buffer;
}

async function activeDevice(
  kind: 'turnstile' | 'card_reader' = 'turnstile',
  ownerOrganisationId = ORG_A,
): Promise<TestDevice> {
  const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
    ownerOrganisationId,
    clientId: clientId(),
    name: 'Gate turnstile',
    kind,
    locationId: locationA,
    ...ENROL_BASE,
  });
  await devices.approve(APPROVE_A, PROJECT_A1, enrolled.device.id, 1);
  return {
    id: enrolled.device.id,
    keyId: enrolled.credential?.keyId ?? '',
    secret: Buffer.from(enrolled.credential?.secret ?? '', 'base64url'),
  };
}

interface Signed {
  readonly headers: Record<string, string>;
  readonly rawBody: Buffer;
}

function signed(device: TestDevice, body: { batchId: string }): Signed {
  const timestamp = Math.floor(Date.now() / 1_000);
  const nonce = randomBytes(18).toString('base64url');
  const signature = computeSignature(
    device.secret,
    signingString({ keyId: device.keyId, timestamp, nonce, body }),
  ).toString('base64url');
  return {
    rawBody: Buffer.from(JSON.stringify(body), 'utf8'),
    headers: {
      [DEVICE_HEADERS.keyId]: device.keyId,
      [DEVICE_HEADERS.timestamp]: String(timestamp),
      [DEVICE_HEADERS.nonce]: nonce,
      [DEVICE_HEADERS.signature]: signature,
    },
  };
}

const send = (request: Signed, route: IngestRoute = 'ingest') =>
  ingest.ingest({
    route,
    headers: request.headers,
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

describe('clientId is unique per tenant, across projects', () => {
  it('answers CLIENT_ID_REUSED when another project already used it', async () => {
    const input = {
      clientId: clientId(),
      name: 'Gate 3',
      kind: 'turnstile',
      locationId: locationA,
      ...ENROL_BASE,
    } as const;
    await devices.enrol(ENROL_A, PROJECT_A1, input);

    await expect(
      devices.enrol(ENROL_A, PROJECT_A2, { ...input, locationId: locationA2 }),
    ).rejects.toMatchObject({ status: 422, code: 'CLIENT_ID_REUSED' });
    expect(await count('attendance_devices', `client_id = '${input.clientId}'`)).toBe(1);
  });
});

describe('organisation scope against the real database', () => {
  it('lists own and overseen devices only, filtered before the page is cut', async () => {
    const subDevice = await devices.enrol(ENROL_A, PROJECT_A1, {
      ownerOrganisationId: ORG_A_SUB,
      clientId: clientId(),
      name: 'Sub gate',
      kind: 'turnstile',
      locationId: locationA,
      ...ENROL_BASE,
    });
    // A newer device of the main contractor: it would fill the first page if filtering came later.
    await activeDevice();

    const own = await devices.list(SUB_A, PROJECT_A1, { limit: 1 }, ANY);
    const main = await devices.list(APPROVE_A, PROJECT_A1, { limit: 100 }, ANY);

    expect(own).toMatchObject({ items: [{ id: subDevice.device.id }], next: null });
    expect(main.items.map((device) => device.id)).toContain(subDevice.device.id);
    await expect(
      devices.approve(APPROVE_A, PROJECT_A1, subDevice.device.id, 1),
    ).resolves.toMatchObject({ status: 'active' });
    // A subcontractor has no login, so the main contractor manages its devices.
    await expect(
      devices.suspend(APPROVE_A, PROJECT_A1, subDevice.device.id, 2, 'other'),
    ).resolves.toMatchObject({ status: 'suspended', ownerOrgId: ORG_A_SUB });
  });
});

describe('device list paging', () => {
  it('skips no device when several share one millisecond of the database clock', async () => {
    for (let i = 0; i < 4; i += 1) await activeDevice();
    await fixture.postgres.adminPool.query(
      `update attendance_devices set created_at = '2026-01-05 10:00:00.123456+00' where project_id = $1`,
      [PROJECT_A1],
    );
    const all = (await devices.list(APPROVE_A, PROJECT_A1, { limit: 200 }, ANY)).items;

    const seen: string[] = [];
    let after: InstantPosition | null | undefined;
    while (after !== null && seen.length <= all.length) {
      const page: Awaited<ReturnType<typeof devices.list>> = await devices.list(
        APPROVE_A,
        PROJECT_A1,
        { limit: 1, after },
        ANY,
      );
      seen.push(...page.items.map((device) => device.id));
      after = page.next;
    }

    expect(seen).toEqual(all.map((device) => device.id));
  });
});

describe("a record-only organisation's devices and the database", () => {
  const OTHER = 'a7a7a7a7-7a7a-47a7-87a7-a7a7a7a7a7a7';
  let device: string;

  const UNLISTED = 'a4a4a4a4-4a4a-44a4-84a4-a4a4a4a4a4a4';

  beforeAll(async () => {
    await fixture.adminExec(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Org A not on the project', '{domestic_subcontractor}')`,
      [UNLISTED, TENANT_A],
    );
    await fixture.adminExec(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Org A enabling', '{enabling_contractor}')`,
      [OTHER, TENANT_A],
    );
    await fixture.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'enabling_contractor', 'user', 'active')`,
      [TENANT_A, PROJECT_A1, OTHER],
    );
  });

  /** A device write as the runtime role, past every check of the service. */
  const suspendAs = (partyOrgId: string | undefined) =>
    database.withScope(
      {
        tenantId: TENANT_A,
        projectId: PROJECT_A1,
        ...(partyOrgId === undefined ? {} : { partyOrgId }),
      },
      (tx) =>
        tx.execute(sql`update attendance_devices set status = 'suspended',
        suspended_by = ${APPROVER_A}, suspended_at = now(), suspend_reason = 'other'
        where id = ${device}`),
    );

  beforeEach(async () => {
    const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
      ownerOrganisationId: ORG_A_SUB,
      clientId: clientId(),
      name: 'Sub turnstile',
      kind: 'turnstile',
      locationId: locationA,
      ...ENROL_BASE,
    });
    device = enrolled.device.id;
    await devices.approve(APPROVE_A, PROJECT_A1, device, 1);
  });

  it.each([
    ['another contractor', OTHER],
    ['an organisation that is not on the project', ORG_B],
    ['no organisation', undefined],
  ])('refuses a write by %s', async (_name, acting) => {
    await expect(failureMessage(suspendAs(acting))).resolves.toBe(
      'the acting organisation may not manage this device',
    );
  });

  it('lets the main contractor write, and ends the right when it leaves the project', async () => {
    await expect(suspendAs(ORG_A)).resolves.toBeDefined();
    await fixture.adminExec(
      `update participants set status = 'suspended' where project_id = $1 and organisation_id = $2`,
      [PROJECT_A1, ORG_A],
    );
    try {
      await expect(failureMessage(suspendAs(ORG_A))).resolves.toBe(
        'the acting organisation may not manage this device',
      );
      await expect(devices.revoke(APPROVE_A, PROJECT_A1, device, 3, 'other')).rejects.toMatchObject(
        { status: 404 },
      );
    } finally {
      await fixture.adminExec(
        `update participants set status = 'active' where project_id = $1 and organisation_id = $2`,
        [PROJECT_A1, ORG_A],
      );
    }
  });

  const rawAs = (partyOrgId: string, statement: ReturnType<typeof sql>) =>
    database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId }, (tx) =>
      tx.execute(statement),
    );
  const REFUSED = 'the acting organisation may not manage this device';

  /** A pending device its owner enrolled for itself, whatever the owner's place on the project. */
  const ownDeviceOf = async (orgId: string): Promise<string> => {
    const enrolled = await devices.enrol(enroller(TENANT_A, ACTOR, orgId), PROJECT_A1, {
      clientId: clientId(),
      name: 'Own device',
      kind: 'turnstile',
      locationId: locationA,
      ...ENROL_BASE,
    });
    return enrolled.device.id;
  };

  const suspendDevice = (id: string) => sql`update attendance_devices set status = 'suspended',
    suspended_by = ${APPROVER_A}, suspended_at = now(), suspend_reason = 'other' where id = ${id}`;

  it('refuses the main contractor of another project', async () => {
    const elsewhere = 'a8a8a8a8-8a8a-48a8-88a8-a8a8a8a8a8a8';
    await fixture.adminExec(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Org A main elsewhere', '{main_contractor}')`,
      [elsewhere, TENANT_A],
    );
    await fixture.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'main_contractor', 'user', 'active')`,
      [TENANT_A, PROJECT_A2, elsewhere],
    );

    await expect(failureMessage(rawAs(elsewhere, suspendDevice(device)))).resolves.toBe(REFUSED);
    await fixture.adminExec(`delete from participants where organisation_id = $1`, [elsewhere]);
  });

  it.each([
    ['an employer that does not take part in the project', UNLISTED],
    ['an employer with its own login', OTHER],
  ])('refuses the main contractor for %s', async (_name, owner) => {
    const theirs = await ownDeviceOf(owner);

    await expect(failureMessage(rawAs(ORG_A, suspendDevice(theirs)))).resolves.toBe(REFUSED);
  });

  it('refuses the main contractor for an employer that also has a login appointment', async () => {
    const mixed = 'a3a3a3a3-3a3a-43a3-83a3-a3a3a3a3a3a3';
    await fixture.adminExec(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Org A both ways', '{domestic_subcontractor,enabling_contractor}')`,
      [mixed, TENANT_A],
    );
    await fixture.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active'),
              ($1, $2, $3, 'enabling_contractor', 'user', 'active')`,
      [TENANT_A, PROJECT_A1, mixed],
    );
    const theirs = await ownDeviceOf(mixed);

    await expect(failureMessage(rawAs(ORG_A, suspendDevice(theirs)))).resolves.toBe(REFUSED);
    await expect(devices.suspend(APPROVE_A, PROJECT_A1, theirs, 1, 'other')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('guards the credential and the insert, not only the device update', async () => {
    await expect(
      failureMessage(
        rawAs(
          OTHER,
          sql`update attendance_device_credentials set state = 'revoked', revoked_at = now()
              where device_id = ${device}`,
        ),
      ),
    ).resolves.toBe(REFUSED);
    await expect(
      failureMessage(
        rawAs(
          OTHER,
          sql`insert into attendance_devices (tenant_id, project_id, location_id, kind, mode,
                credential_class, name, owner_org_id, client_id, enrol_fingerprint, enrolled_by)
              select tenant_id, project_id, location_id, kind, mode, credential_class, 'Planted',
                owner_org_id, gen_random_uuid(), enrol_fingerprint, enrolled_by
              from attendance_devices where id = ${device}`,
        ),
      ),
    ).resolves.toBe(REFUSED);
  });

  describe.each(['suspended', 'removed'])('when the record-only employer is %s', (status) => {
    let pending: string;
    let live: TestDevice;

    const setEmployer = (value: string) =>
      fixture.adminExec(
        `update participants set status = $1 where project_id = $2 and organisation_id = $3`,
        [value, PROJECT_A1, ORG_A_SUB],
      );

    beforeEach(async () => {
      live = await activeDevice('turnstile', ORG_A_SUB);
      const enrolled = await devices.enrol(ENROL_A, PROJECT_A1, {
        ownerOrganisationId: ORG_A_SUB,
        clientId: clientId(),
        name: 'Waiting',
        kind: 'turnstile',
        locationId: locationA,
        ...ENROL_BASE,
      });
      pending = enrolled.device.id;
      await setEmployer(status);
    });

    afterEach(async () => {
      await setEmployer('active');
    });

    it('lets the main contractor see, suspend and revoke its devices, secret included', async () => {
      await expect(devices.view(APPROVE_A, PROJECT_A1, live.id, ANY)).resolves.toMatchObject({
        ownerActive: false,
      });
      const listed = await devices.list(APPROVE_A, PROJECT_A1, { limit: 100 }, ANY);
      expect(listed.items.map((item) => item.id)).toContain(live.id);

      await devices.suspend(APPROVE_A, PROJECT_A1, live.id, 2, 'other');
      await expect(
        devices.revoke(APPROVE_A, PROJECT_A1, live.id, 3, 'stolen'),
      ).resolves.toMatchObject({ status: 'revoked' });
      expect(
        await count(
          'attendance_device_credentials',
          `device_id = '${live.id}' and state = 'active'`,
        ),
      ).toBe(0);
    });

    it('refuses to enrol or approve, in the service and in the database', async () => {
      await expect(devices.approve(APPROVE_A, PROJECT_A1, pending, 1)).rejects.toMatchObject({
        status: 422,
      });
      await expect(
        failureMessage(
          rawAs(
            ORG_A,
            sql`update attendance_devices set status = 'active', approved_by = ${APPROVER_A},
                approved_at = now() where id = ${pending}`,
          ),
        ),
      ).resolves.toBe(REFUSED);
      await expect(
        devices.enrol(ENROL_A, PROJECT_A1, {
          ownerOrganisationId: ORG_A_SUB,
          clientId: clientId(),
          name: 'New',
          kind: 'turnstile',
          locationId: locationA,
          ...ENROL_BASE,
        }),
      ).rejects.toMatchObject({ status: 422 });
    });

    it('lets a credential be revoked but not issued or brought back', async () => {
      const revoke = sql`update attendance_device_credentials set state = 'revoked',
          revoked_at = now() where device_id = ${live.id}`;
      await expect(rawAs(ORG_A, revoke)).resolves.toBeDefined();

      await expect(
        failureMessage(
          rawAs(
            ORG_A,
            sql`update attendance_device_credentials set state = 'active', revoked_at = null
                where device_id = ${live.id}`,
          ),
        ),
      ).resolves.toBe(REFUSED);
      await expect(
        failureMessage(
          rawAs(
            ORG_A,
            sql`insert into attendance_device_credentials
                  (tenant_id, project_id, device_id, sealed_secret, sealing_key_id)
                select tenant_id, project_id, device_id, sealed_secret, sealing_key_id
                from attendance_device_credentials where device_id = ${live.id}`,
          ),
        ),
      ).resolves.toBe(REFUSED);
    });

    it('keeps the punches as evidence, flagged and audited', async () => {
      const response = await send(signed(live, batch([event(1), event(2)])));

      expect(response.results.map((result) => result.status)).toEqual(['accepted', 'accepted']);
      expect(
        await count('attendance_ingest', `device_id = '${live.id}' and employer_inactive`),
      ).toBe(2);
      expect(
        await count(
          'audit_event',
          `record_id = '${live.id}' and action = 'attendance_ingest.employer_inactive'`,
        ),
      ).toBe(1);
    });
  });

  it("keeps a manpower agency's workers on the main contractor's devices: the agency owns none", async () => {
    const agency = 'a6a6a6a6-6a6a-46a6-86a6-a6a6a6a6a6a6';
    await fixture.adminExec(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Org A labour supply', '{manpower_agency}')`,
      [agency, TENANT_A],
    );
    await fixture.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'manpower_agency', 'record_only', 'active')`,
      [TENANT_A, PROJECT_A1, agency],
    );
    // The gate the agency's workers clock in on: the main contractor's own device.
    const gate = await activeDevice();

    await expect(devices.get(APPROVE_A, PROJECT_A1, gate.id)).resolves.toMatchObject({
      ownerOrgId: ORG_A,
    });
    expect(await count('attendance_devices', `owner_org_id = '${agency}'`)).toBe(0);
    await expect(
      database
        .withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: agency }, (tx) =>
          tx.execute(sql`update attendance_devices set status = 'suspended',
            suspended_by = ${APPROVER_A}, suspended_at = now(), suspend_reason = 'other'
            where id = ${gate.id}`),
        )
        .then(
          () => 'written',
          () => 'refused',
        ),
    ).resolves.toBe('refused');
  });

  it('refuses the main contractor for an organisation that has its own login', async () => {
    await expect(
      devices.enrol(ENROL_A, PROJECT_A1, {
        ownerOrganisationId: OTHER,
        clientId: clientId(),
        name: 'X',
        kind: 'card_reader',
        locationId: locationA,
        ...ENROL_BASE,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('says why when the project has no main contractor', async () => {
    await fixture.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active')`,
      [TENANT_A, PROJECT_A2, ORG_A_SUB],
    );
    await expect(
      devices.enrol(ENROL_A, PROJECT_A2, {
        ownerOrganisationId: ORG_A_SUB,
        clientId: clientId(),
        name: 'X',
        kind: 'card_reader',
        locationId: locationA2,
        ...ENROL_BASE,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('no main contractor') as string,
    });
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
    expect((await devices.list(ENROL_B, PROJECT_B1, { limit: 100 }, ANY)).items).toEqual([]);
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

  it("does not open tenant A's device with a key id that claims tenant B", async () => {
    const own = await activeDevice();
    const forged = { ...own, keyId: own.keyId.replace(TENANT_A, TENANT_B) };

    expect(await outcome(send(signed(forged, batch([event(1)]))))).toBeInstanceOf(
      DeviceAuthenticationError,
    );
    expect(await count('attendance_ingest', `device_id = '${own.id}'`)).toBe(0);
  });

  it('gives the application role no read of event content, only the key and hash columns', async () => {
    const readContent = await database
      .withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, async (tx) =>
        tx.execute(sql`select worker_ref from attendance_ingest`),
      )
      .catch((e: unknown) => e);
    const readHashes = await database.withScope(
      { tenantId: TENANT_B, projectId: PROJECT_A1 },
      async (tx) =>
        tx.execute(sql`select device_id, device_seq, payload_hash from attendance_ingest`),
    );

    expect(readContent).toBeInstanceOf(Error);
    // Tenant B has no devices: the read policy shows nothing of tenant A.
    expect(readHashes.rows).toEqual([]);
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
      // Six years old, from a correct clock: uploaded late, not skewed.
      { deviceSeq: 2, status: 'accepted', flags: [] },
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
    expect(row.rows[0]?.skew_flagged).toBe(false);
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
    // Hold the device row until all the uploads are waiting inside their transactions, so they
    // really overlap: left to themselves they mostly run one after the other.
    const holder = await fixture.postgres.adminPool.connect();
    let uploads: ReturnType<typeof send>[];
    try {
      await holder.query('begin');
      await holder.query('select 1 from attendance_devices where id = $1 for update', [device.id]);
      uploads = Array.from({ length: POOL_MAX }, () => send(signed(device, body)));
      await vi.waitFor(
        async () => {
          expect(await count('pg_stat_activity', `wait_event_type = 'Lock'`)).toBe(POOL_MAX);
        },
        { timeout: 10_000, interval: 50 },
      );
      await holder.query('commit');
    } finally {
      await holder.query('rollback');
      holder.release();
    }

    const results = await Promise.all(uploads);

    const statuses = results.flatMap((r) => r.results.map((x) => x.status));
    expect(statuses.filter((s) => s === 'accepted')).toHaveLength(1);
    expect(statuses.filter((s) => s === 'duplicate')).toHaveLength(POOL_MAX - 1);
    expect(await count('attendance_ingest', `device_id = '${device.id}'`)).toBe(1);
  });

  it('accepts a batch whatever its timestamp (no time-based rejection)', async () => {
    const device = await activeDevice();
    const body = batch([event(1)]);
    const timestamp = 1_700_000_000; // years ago
    const nonce = 'nonce-0123456789abcdef';
    const signature = computeSignature(
      device.secret,
      signingString({ keyId: device.keyId, timestamp, nonce, body }),
    ).toString('base64url');

    const response = await send({
      rawBody: Buffer.from(JSON.stringify(body)),
      headers: {
        [DEVICE_HEADERS.keyId]: device.keyId,
        [DEVICE_HEADERS.timestamp]: String(timestamp),
        [DEVICE_HEADERS.nonce]: nonce,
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

  it('refuses a tampered body with unchanged headers', async () => {
    const device = await activeDevice();
    const request = signed(device, batch([event(1)]));
    const tampered = {
      ...(JSON.parse(request.rawBody.toString()) as object),
      events: [event(1, { workerRef: 'W-7' })],
    };

    expect(
      await outcome(send({ ...request, rawBody: Buffer.from(JSON.stringify(tampered)) })),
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
