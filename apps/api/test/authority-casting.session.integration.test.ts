/**
 * Casting windows (M12-4a, design `authority-approvals-and-inspections.md` §2.6.5, AC-AA-21, 23
 * and 25), with real sessions: a passed structural inspection opens a window, the whole project
 * reads it, and the company that received the visit records the pour.
 */
import {
  authorityVisitDetailSchema,
  type CastingWindow,
  castingWindowListSchema,
  castingWindowSchema,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type Person, seatsOn } from './support/seats.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;

let fixture: Awaited<ReturnType<typeof startWorkflowPostgres>>;
let app: StartedAuthApp;
let client: Person;
let consultant: Person;
/** The host of every visit. */
let liaison: Person;
/** A second main contractor, who hosts no visit here. */
let rival: Person;
/** A person of the host who may read visits and not edit them. */
let foreman: Person;
/** On another project only. */
let stranger: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function company(partyType: string, role: string, project = PROJECT): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(project);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await seatAs(person, role);
  return person;
}

async function seatAs(person: Person, role: string): Promise<void> {
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
}

const headers = (version?: number) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${randomUUID()}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

/** One session for each person, as a browser keeps it: every new sign-in counts against the limit. */
const sessions = new Map<string, Promise<Browser>>();
function signedIn({ subject }: Person): Promise<Browser> {
  const held = sessions.get(subject);
  if (held !== undefined) return held;
  const browser = new Browser(app);
  const opened = browser.signIn(subject).then(() => browser);
  sessions.set(subject, opened);
  return opened;
}

async function send(
  person: Person,
  method: 'POST' | 'GET',
  url: string,
  body?: object,
  version?: number,
) {
  const browser = await signedIn(person);
  return method === 'GET'
    ? browser.request('GET', `${BASE}${url}`)
    : browser.request(method, `${BASE}${url}`, headers(version), undefined, body);
}

interface Reply {
  readonly statusCode: number;
  readonly body: string;
}

async function ok(response: Promise<Reply>, status = 200): Promise<unknown> {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  return JSON.parse(got.body);
}

const code = async (response: Promise<Reply>) => {
  const got = await response;
  return [got.statusCode, (JSON.parse(got.body) as { code?: string }).code];
};

/** A place of its own for each test, so no window of one reaches another. */
async function place(): Promise<string> {
  const id = randomUUID();
  const code = `P${id.slice(0, 8).toUpperCase()}`;
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', $4, 'Slab', '/' || $4, 0, $5, $5)`,
    [id, TENANT, PROJECT, code, liaison.userId],
  );
  return id;
}

async function jurisdiction(emirate: string): Promise<void> {
  await run(
    `insert into authority_project_profiles
       (tenant_id, project_id, jurisdiction_level, emirate, attributes, updated_by)
     values ($1, $2, 'emirate', $3, '{}', $4)
     on conflict (tenant_id, project_id) do update set emirate = excluded.emirate`,
    [TENANT, PROJECT, emirate, client.userId],
  );
}

/** A visit that took place, with the result given. Returns the visit. */
async function inspected(
  locationNodeId: string,
  result = 'passed',
  inspectionType = 'structural_pour',
): Promise<string> {
  const requested = authorityVisitDetailSchema.parse(
    await ok(
      send(liaison, 'POST', '/authority-inspections', {
        authorityKey: 'demo.municipality',
        authorityKind: 'municipality',
        inspectionType,
        locationNodeId,
      }),
      201,
    ),
  );
  const url = `/authority-inspections/${requested.id}`;
  const slot = { scheduledStart: '2026-03-02T06:00:00.000Z' };
  const booked = authorityVisitDetailSchema.parse(
    await ok(send(liaison, 'POST', `${url}/schedule`, slot, requested.rowVersion)),
  );
  const held = authorityVisitDetailSchema.parse(
    await ok(send(liaison, 'POST', `${url}/mark-held`, undefined, booked.rowVersion)),
  );
  const report = randomUUID();
  await run(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key, scanned_at)
     values ($1, $2, $3, 'authority_inspection', $4, $5, 'report.pdf', 'application/pdf',
       100, 'clean', $6, now())`,
    [
      report,
      TENANT,
      PROJECT,
      requested.id,
      liaison.userId,
      `t/${TENANT}/${PROJECT}/stored/${report}`,
    ],
  );
  const outcome = { result, reportAttachmentId: report };
  await ok(send(liaison, 'POST', `${url}/record-result`, outcome, held.rowVersion));
  return requested.id;
}

const windows = async (person = liaison): Promise<CastingWindow[]> =>
  castingWindowListSchema.parse(await ok(send(person, 'GET', '/casting-windows?limit=100'))).items;

/** The windows of a place, newest first. */
const windowsAt = async (locationNodeId: string, person = liaison) =>
  (await windows(person)).filter((one) => one.locationNodeId === locationNodeId);

async function onlyWindowAt(locationNodeId: string): Promise<CastingWindow> {
  const found = await windowsAt(locationNodeId);
  expect(found).toHaveLength(1);
  const [first] = found;
  if (first === undefined) throw new Error('No window to read.');
  return first;
}

const cast = (person: Person, window: CastingWindow, castOn: string, version = window.rowVersion) =>
  send(person, 'POST', `/casting-windows/${window.id}/record-cast`, { castOn }, version);

const today = () => dubaiDateOf(new Date());

beforeAll(async () => {
  fixture = await startWorkflowPostgres();
  const database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  for (const [id, codeName] of [
    [PROJECT, 'TWR'],
    [OTHER_PROJECT, 'OTH'],
  ]) {
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', $3)`, [
      id,
      TENANT,
      codeName,
    ]);
  }
  client = await company('developer', 'project_director');
  await run(`update organisations set tenant_owned = true where id = $1`, [client.organisationId]);
  consultant = await company('lead_consultant', 'resident_engineer');
  liaison = await company('main_contractor', 'permits_liaison');
  foreman = await seatsOn(run, TENANT).colleague(PROJECT, liaison, 'foreman');
  await seatAs(foreman, 'foreman');
  rival = await company('main_contractor', 'permits_liaison');
  stranger = await company('main_contractor', 'permits_liaison', OTHER_PROJECT);
  await jurisdiction('dubai');
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a passed structural inspection', () => {
  it('opens a window of seven UAE days that every member of the project reads', async () => {
    const at = await place();
    const visitId = await inspected(at);
    const window = await onlyWindowAt(at);
    expect(window).toMatchObject({
      inspectionId: visitId,
      windowDays: 7,
      state: 'open',
      castOn: null,
      castAfterWindow: false,
      mayRecordCast: true,
    });
    const days = (Date.parse(window.validUntil) - Date.parse(window.validFrom)) / 86_400_000;
    expect(days).toBeGreaterThan(7);
    expect(days).toBeLessThanOrEqual(8);
    // UAE midnight.
    expect(window.validUntil).toMatch(/T20:00:00\.000Z$/u);
    for (const person of [client, consultant, rival, foreman]) {
      expect(await windowsAt(at, person)).toMatchObject([{ id: window.id, mayRecordCast: false }]);
    }
    expect((await send(stranger, 'GET', '/casting-windows')).statusCode).toBe(404);
  });

  it.each([
    ['a failed result', 'failed', 'structural_pour', 'dubai'],
    ['another type of inspection', 'passed', 'fire_systems_installation', 'dubai'],
    ['a jurisdiction without the rule', 'passed', 'structural_pour', 'sharjah'],
  ])('opens none after %s', async (_name, result, type, emirate) => {
    await jurisdiction(emirate);
    const at = await place();
    try {
      await inspected(at, result, type);
    } finally {
      await jurisdiction('dubai');
    }
    expect(await windowsAt(at)).toEqual([]);
  });

  it('takes the place of the open window of the same element', async () => {
    const at = await place();
    await inspected(at);
    const second = await inspected(at);
    expect((await windowsAt(at)).map((one) => [one.inspectionId === second, one.state])).toEqual([
      [true, 'open'],
      [false, 'superseded'],
    ]);
  });

  it('is listed a page at a time, newest first', async () => {
    const first = castingWindowListSchema.parse(
      await ok(send(client, 'GET', '/casting-windows?limit=1')),
    );
    expect(first.nextCursor).not.toBeNull();
    const second = castingWindowListSchema.parse(
      await ok(send(client, 'GET', `/casting-windows?limit=1&cursor=${String(first.nextCursor)}`)),
    );
    const all = await windows(client);
    expect([first.items[0]?.id, second.items[0]?.id]).toEqual([all[0]?.id, all[1]?.id]);
  });
});

describe('recording the pour', () => {
  it('is for the company that received the visit, and only who may edit its visits', async () => {
    const at = await place();
    await inspected(at);
    const window = await onlyWindowAt(at);
    for (const person of [client, consultant, rival, foreman]) {
      expect(await code(cast(person, window, today()))).toEqual([403, 'FORBIDDEN']);
    }
    expect((await cast(stranger, window, today())).statusCode).toBe(404);
    const done = castingWindowSchema.parse(await ok(cast(liaison, window, today())));
    expect(done).toMatchObject({
      state: 'cast',
      castOn: today(),
      castAfterWindow: false,
      mayRecordCast: false,
      rowVersion: window.rowVersion + 1,
    });
    // Once only.
    expect(await code(cast(liaison, done, today()))).toEqual([422, 'REQUIREMENT_NOT_OPEN']);
  });

  it('follows the visit to the company that has taken it over', async () => {
    const at = await place();
    const visitId = await inspected(at);
    await run(`update authority_inspections set host_org_id = $2 where id = $1`, [
      visitId,
      rival.organisationId,
    ]);
    const window = await onlyWindowAt(at);
    expect(await code(cast(liaison, window, today()))).toEqual([403, 'FORBIDDEN']);
    await ok(cast(rival, window, today()));
  });

  it('refuses a day to come, a day before the pass and an old version', async () => {
    const at = await place();
    await inspected(at);
    const window = await onlyWindowAt(at);
    expect(await code(cast(liaison, window, '2099-01-01'))).toEqual([400, 'VALIDATION_FAILED']);
    expect(await code(cast(liaison, window, '2020-01-01'))).toEqual([400, 'VALIDATION_FAILED']);
    expect(await code(cast(liaison, window, today(), 9))).toEqual([409, 'STALE_VERSION']);
    expect((await onlyWindowAt(at)).state).toBe('open');
  });

  it('flags a late pour and refuses none', async () => {
    const at = await place();
    await inspected(at);
    // Passed nine days ago, so the window has run out.
    await run(
      `update casting_windows set valid_from = now() - interval '10 days',
         valid_until = now() - interval '2 days' where location_node_id = $1`,
      [at],
    );
    const window = await onlyWindowAt(at);
    expect(window.state).toBe('expired');
    const done = await ok(cast(liaison, window, today()));
    expect(done).toMatchObject({ state: 'cast', castAfterWindow: true });
  });
});
