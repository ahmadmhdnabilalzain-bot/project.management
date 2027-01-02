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

/**
 * The company that holds a blocker can always acknowledge and clear it (design BR-2), whichever
 * side of the contract it is on, and gets no other right over it. Signed-in browsers only.
 */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let raiser: Person;
let third: Person;
const holders: Record<string, Person> = {};

const HOLDERS = [
  {
    name: 'the developer representative',
    partyType: 'developer',
    role: 'developer_representative',
  },
  {
    name: 'the design manager of a consultant',
    partyType: 'lead_consultant',
    role: 'lead_consultant_design_manager',
  },
] as const;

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
  for (const holder of HOLDERS) holders[holder.role] = await people.seat(PROJECT, holder);
  // The product gives a seat its disciplines; a design manager without any may act on nothing.
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines":"all"}'
     where tenant_id = $1 and role_key = 'lead_consultant_design_manager'`,
    [TENANT],
  );
  third = await people.seat(PROJECT, {
    partyType: 'developer',
    role: 'developer_representative',
  });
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

async function raisedAgainst(holder: Person): Promise<string> {
  const created = await send(await signedIn(raiser), BASE, {
    clientId: randomUUID(),
    blockedOrgId: raiser.organisationId,
    blockingOrgId: holder.organisationId,
    reasonCategory: 'preceding_work',
    titleEn: 'Decision awaited',
    locationId: LOCATION,
    neededBy: '2099-01-01',
    impactLevel: 'high',
    source: { kind: 'manual' },
  });
  expect(created.statusCode, created.body).toBe(201);
  return created.json<{ blockerId: string }>().blockerId;
}

const holderOf = (role: string): Person => {
  const person = holders[role];
  if (person === undefined) throw new Error(`no holder seated as ${role}`);
  return person;
};

describe.each(HOLDERS)('a blocker held by $name', ({ role }) => {
  it('is_acknowledged_and_cleared_by_them', async () => {
    const id = await raisedAgainst(holderOf(role));
    const browser = await signedIn(holderOf(role));

    const seen = await browser.request('GET', `${BASE}/${id}`);
    expect(seen.statusCode, seen.body).toBe(200);
    expect(seen.json<{ actions: string[] }>().actions).toEqual(['acknowledge', 'resolve']);

    const taken = await send(browser, `${BASE}/${id}/acknowledge`, {}, '"1"');
    expect(taken.statusCode, taken.body).toBe(200);
    const cleared = await send(browser, `${BASE}/${id}/resolve`, {}, '"2"');
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect(cleared.json()).toMatchObject({ status: 'resolved' });
  });

  it('does_not_let_them_name_a_clear_date_while_acknowledging', async () => {
    const id = await raisedAgainst(holderOf(role));
    const browser = await signedIn(holderOf(role));

    const body = { expectedClearDate: '2099-02-01' };
    const answer = await send(browser, `${BASE}/${id}/acknowledge`, body, '"1"');

    expect(answer.statusCode, answer.body).toBe(403);
    const still = await browser.request('GET', `${BASE}/${id}`);
    expect(still.json()).toMatchObject({ acknowledgedAt: null, expectedClearDate: null });
  });

  it('gives_them_no_other_step', async () => {
    const id = await raisedAgainst(holderOf(role));
    const browser = await signedIn(holderOf(role));

    for (const [step, body] of [
      ['redate', { expectedClearDate: '2099-02-01' }],
      ['reassign', { blockingOrgId: third.organisationId, reason: 'Theirs' }],
      ['confirm', {}],
      ['cancel', { reason: 'Error' }],
    ] as const) {
      const answer = await send(browser, `${BASE}/${id}/${step}`, body, '"1"');
      expect(answer.statusCode, `${step}: ${answer.body}`).toBe(403);
    }
  });
});

describe('a company that does not hold the blocker', () => {
  it('cannot_acknowledge_or_clear_it', async () => {
    const id = await raisedAgainst(holderOf('developer_representative'));
    const browser = await signedIn(third);

    for (const step of ['acknowledge', 'resolve']) {
      const answer = await send(browser, `${BASE}/${id}/${step}`, {}, '"1"');
      expect(answer.statusCode, `${step}: ${answer.body}`).toBeGreaterThanOrEqual(403);
    }
    const still = await (await signedIn(raiser)).request('GET', `${BASE}/${id}`);
    expect(still.json()).toMatchObject({ status: 'open', acknowledgedAt: null });
  });
});

describe('a holder whose role is limited to disciplines', () => {
  const limit = (disciplines: readonly string[]) =>
    fixture.adminPool.query(
      `update project_member_roles set abac_conditions = $2
       where tenant_id = $1 and role_key = 'lead_consultant_design_manager'`,
      [TENANT, JSON.stringify({ disciplines })],
    );
  afterAll(() => limit(['all']).then(() => undefined));

  it('still_acknowledges_and_clears_a_blocker_that_names_no_discipline', async () => {
    const holder = holderOf('lead_consultant_design_manager');
    const id = await raisedAgainst(holder);
    await limit(['ARCH']);
    const browser = await signedIn(holder);

    const seen = await browser.request('GET', `${BASE}/${id}`);
    expect(seen.statusCode, seen.body).toBe(200);
    expect(seen.json()).toMatchObject({ discipline: null, actions: ['acknowledge', 'resolve'] });

    const taken = await send(browser, `${BASE}/${id}/acknowledge`, {}, '"1"');
    expect(taken.statusCode, taken.body).toBe(200);
    const cleared = await send(browser, `${BASE}/${id}/resolve`, {}, '"2"');
    expect(cleared.statusCode, cleared.body).toBe(200);
  });
});
