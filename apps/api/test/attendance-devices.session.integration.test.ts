import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** The resume route and the id check for people who really sign in. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
let approver: Person;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const DEVICES = `/api/v1/projects/${PROJECT}/attendance-devices`;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
  approver = await people.seat(PROJECT);
  await run(
    `insert into location_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'GATE', 'Gate', '/GATE', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, approver.userId],
  );
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

/** A device of the approver's company that `suspender` stopped. */
async function suspendedDevice(suspender: string): Promise<string> {
  const id = randomUUID();
  const enroller = (await people.seat(PROJECT)).userId;
  await run(
    `insert into attendance_devices (id, tenant_id, project_id, location_id, kind, status, name,
       owner_org_id, client_id, enrol_fingerprint, enrolled_by, approved_by, approved_at,
       suspended_by, suspended_at, suspend_reason, row_version)
     values ($1, $2, $3, $4, 'turnstile', 'suspended', 'Gate', $5, $6, 'x', $7, $8, now(),
       $9, now(), 'investigation', 3)`,
    [
      id,
      TENANT,
      PROJECT,
      LOCATION,
      approver.organisationId,
      randomUUID(),
      enroller,
      approver.userId,
      suspender,
    ],
  );
  return id;
}

async function signedIn(): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(approver.subject);
  return browser;
}

const resume = (browser: Browser, id: string, key: string, rowVersion = 3) =>
  browser.request('POST', `${DEVICES}/${id}/resume`, {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    'if-match': `"${String(rowVersion)}"`,
    'idempotency-key': `"${key}"`,
  });

describe('resuming a device in a signed-in session', () => {
  it('makes it active once, and answers a repeat of the key the same way', async () => {
    const browser = await signedIn();
    const id = await suspendedDevice((await people.seat(PROJECT)).userId);
    const key = randomUUID();

    const first = await resume(browser, id, key);
    const again = await resume(browser, id, key);

    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toMatchObject({ status: 'active', rowVersion: 4, rejectedScans: 0 });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(again.headers.etag).toBe('"4"');
  });

  it('refuses the person who suspended it', async () => {
    const browser = await signedIn();
    const id = await suspendedDevice(approver.userId);

    const response = await resume(browser, id, randomUUID());

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'SEGREGATION_OF_DUTIES' });
  });

  it('needs an Idempotency-Key and the current rowVersion', async () => {
    const browser = await signedIn();
    const id = await suspendedDevice((await people.seat(PROJECT)).userId);

    const unkeyed = await browser.request('POST', `${DEVICES}/${id}/resume`, {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'if-match': '"3"',
    });
    const stale = await resume(browser, id, randomUUID(), 2);

    expect(unkeyed.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it('answers 404 to an id that is not a UUID', async () => {
    const browser = await signedIn();

    const response = await browser.request('GET', `${DEVICES}/abc`);

    expect(response.statusCode, response.body).toBe(404);
  });
});

describe('where a gate may stand', () => {
  const PATH = `/api/v1/projects/${PROJECT}/attendance/gate-locations`;
  const as = async (roleKey: string) => {
    const person = await people.colleague(PROJECT, approver, roleKey);
    const browser = new Browser(app);
    await browser.signIn(person.subject);
    return browser;
  };

  it('is listed for whoever may enrol a device, who prepares no record', async () => {
    const response = await (await as('security_supervisor')).request('GET', PATH);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      data: [{ id: LOCATION, code: 'GATE', nameEn: 'Gate', level: 1 }],
      page: { nextCursor: null },
    });
  });

  it('is refused to whoever may not', async () => {
    const response = await (await as('timekeeper_hr')).request('GET', PATH);

    expect(response.statusCode, response.body).toBe(404);
  });
});
