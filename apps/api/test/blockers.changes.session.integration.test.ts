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

/** Re-date, cancel and reassign as a signed-in browser, with the principal the session builds. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let raiser: Person;
let holder: Person;
let third: Person;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/blockers`;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  raiser = await people.seat(PROJECT);
  holder = await people.seat(PROJECT);
  third = await people.seat(PROJECT);
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, raiser.userId],
  );
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const signedIn = async (person: Person): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
};

const send = (browser: Browser, url: string, payload: object, ifMatch?: string) =>
  browser.request(
    'POST',
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
    },
    undefined,
    payload,
  );

async function raised(browser: Browser): Promise<string> {
  const created = await send(browser, BASE, {
    clientId: randomUUID(),
    blockedOrgId: raiser.organisationId,
    blockingOrgId: holder.organisationId,
    reasonCategory: 'preceding_work',
    titleEn: 'Ceiling not ready',
    locationId: LOCATION,
    neededBy: '2099-01-01',
    impactLevel: 'high',
    source: { kind: 'manual' },
  });
  expect(created.statusCode, created.body).toBe(201);
  return created.json<{ blockerId: string }>().blockerId;
}

describe('the counts, with a session', () => {
  const counts = async (person: Person) => {
    const browser = await signedIn(person);
    const response = await browser.request('GET', `${BASE}/summary`, {});
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ open: number }>().open;
  };

  it('counts_for_each_company_only_what_it_is_a_party_to', async () => {
    // A company below the main contractor, with no part in the blocker it must not count.
    const third = await seatsOn(
      (text, values) => fixture.adminPool.query(text, values),
      TENANT,
    ).seat(PROJECT);
    await fixture.adminPool.query(
      `update participants set party_type = 'enabling_contractor' where id = $1`,
      [third.participantId],
    );
    const before = await Promise.all([raiser, holder, third].map(counts));
    await raised(await signedIn(raiser));

    const after = await Promise.all([raiser, holder, third].map(counts));
    expect(after.map((open, i) => open - (before[i] ?? 0))).toEqual([1, 1, 0]);
  });
});

describe('changing a blocker with a session', () => {
  it('redate_is_taken_by_the_blocking_company', async () => {
    const id = await raised(await signedIn(raiser));
    const body = { expectedClearDate: '2099-02-01' };

    const theirs = await send(await signedIn(raiser), `${BASE}/${id}/redate`, body, '"1"');
    expect(theirs.statusCode, theirs.body).toBe(403);
    const own = await send(await signedIn(holder), `${BASE}/${id}/redate`, body, '"1"');
    expect(own.statusCode, own.body).toBe(200);
    expect(own.json()).toMatchObject(body);
  });

  it('cancel_is_taken_by_the_raising_company', async () => {
    const browser = await signedIn(raiser);
    const id = await raised(browser);

    const own = await send(browser, `${BASE}/${id}/cancel`, { reason: 'Error' }, '"1"');

    expect(own.statusCode, own.body).toBe(200);
    expect(own.json()).toMatchObject({ status: 'cancelled' });
  });

  it('reassign_is_taken_by_a_main_contractor', async () => {
    const browser = await signedIn(raiser);
    const id = await raised(browser);
    const body = { blockingOrgId: third.organisationId, reason: 'Theirs' };

    const moved = await send(browser, `${BASE}/${id}/reassign`, body, '"1"');

    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json()).toMatchObject({ blockingOrgId: third.organisationId });
  });
});
