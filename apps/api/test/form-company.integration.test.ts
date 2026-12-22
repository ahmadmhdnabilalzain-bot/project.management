import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** The template routes name no project: a signed-in person acts there with company roles only. */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const DEFINITIONS = '/api/v1/form-definitions';

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

const text = (value: string) => ({ en: value, ar: 'نص' });
const document = {
  schema: 1,
  key: 'company.check',
  title: text('Check'),
  kind: 'checklist',
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    { key: 'main', title: text('Main'), fields: [{ key: 'ok', type: 'check', label: text('OK') }] },
  ],
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

/** A project manager seated on the project, with a company role when one is named. */
async function signedIn(companyRole?: string): Promise<{ browser: Browser; person: Person }> {
  const person = await people.seat(PROJECT);
  if (companyRole !== undefined) {
    await run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, $1 from memberships where user_id = $2`,
      [companyRole, person.userId],
    );
  }
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { browser, person };
}

const post = (browser: Browser, url: string, payload?: object, ifMatch?: string) =>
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

describe('form templates through a real session', () => {
  it("let a company's administrator create, publish and list its own", async () => {
    const { browser, person } = await signedIn('organisation_admin');
    const created = await post(browser, DEFINITIONS, { document });
    expect(created.statusCode, created.body).toBe(201);
    const { id, ownerOrgId } = created.json<{ id: string; ownerOrgId: string }>();
    const published = await post(browser, `${DEFINITIONS}/${id}/versions`, undefined, '"1"');
    const listed = await browser.request('GET', DEFINITIONS);

    expect(ownerOrgId).toBe(person.organisationId);
    expect(published.statusCode, published.body).toBe(201);
    expect(listed.json<{ items: { id: string }[] }>().items.map((item) => item.id)).toEqual([id]);
  });

  it('give a project seat nothing, though it is a project manager', async () => {
    const { browser } = await signedIn();
    const statuses = [
      (await browser.request('GET', DEFINITIONS)).statusCode,
      (await post(browser, DEFINITIONS, { document })).statusCode,
    ];

    expect(statuses).toEqual([404, 404]);
  });
});
