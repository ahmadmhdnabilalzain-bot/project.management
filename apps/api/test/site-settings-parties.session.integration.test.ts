// Who may change what holds for the whole project, asked through real sessions: with one main
// contractor it changes the settings; with two, no contractor does.
import { randomUUID } from 'node:crypto';
import { siteSettingsSchema } from '@pm/contracts';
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

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
const browsers: Record<string, Browser> = {};
let second: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const part = (person: Person, partyType: string, role: string | null) =>
  Promise.all([
    run(`update participants set party_type = $2 where id = $1`, [person.participantId, partyType]),
    role === null
      ? run(
          `delete from project_member_roles where project_member_id in
             (select id from project_members where user_id = $1)`,
          [person.userId],
        )
      : run(
          `update project_member_roles set role_key = $2 where project_member_id in
             (select id from project_members where user_id = $1)`,
          [person.userId, role],
        ),
  ]);

/** The host company's administrator: the role is held in the company, with none on the project. */
async function makeHostAdministrator(person: Person): Promise<void> {
  await part(person, 'developer', null);
  const trigger = 'trigger organisations_tenant_owned_stays';
  await run(`alter table organisations disable ${trigger}`);
  await run(`update organisations set tenant_owned = true where id = $1`, [person.organisationId]);
  await run(`alter table organisations enable ${trigger}`);
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, 'tenant_admin' from memberships where user_id = $1`,
    [person.userId],
  );
}

const signIn = async (who: string, person: Person): Promise<void> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  browsers[who] = browser;
};

const browser = (who: string): Browser => {
  const found = browsers[who];
  if (found === undefined) throw new Error(`Nobody signed in as ${who}.`);
  return found;
};

const read = (who: string, path = 'site-settings') =>
  browser(who).request('GET', `${BASE}/${path}`);

const version = async (): Promise<string> => {
  const { rows } = await run(
    `select row_version from site_project_settings where project_id = $1`,
    [PROJECT],
  );
  const [row] = rows as { row_version: number }[];
  return `"${String(row?.row_version ?? 1)}"`;
};

const change = async (who: string, payload: object): Promise<number> => {
  const response = await browser(who).request(
    'PATCH',
    `${BASE}/site-settings`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      'if-match': await version(),
    },
    undefined,
    payload,
  );
  return response.statusCode;
};

const mayChange = async (who: string) => {
  const response = await read(who);
  return response.statusCode === 200
    ? siteSettingsSchema.parse(response.json()).mayChange
    : response.statusCode;
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
  const main = await people.seat(PROJECT);
  second = await people.seat(PROJECT);
  const consultant = await people.seat(PROJECT);
  const client = await people.seat(PROJECT);
  const administrator = await people.seat(PROJECT);
  await part(second, 'main_contractor', 'project_manager');
  await part(consultant, 'supervision_consultant', 'resident_engineer');
  await part(client, 'developer', 'developer_representative');
  await makeHostAdministrator(administrator);
  await run(`update participants set status = 'removed' where id = $1`, [second.participantId]);
  await signIn('main', main);
  await signIn('consultant', consultant);
  await signIn('client', client);
  await signIn('administrator', administrator);
}, 300_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const secondIs = (status: string) =>
  run(`update participants set status = $2 where id = $1`, [second.participantId, status]);

describe('a project with one main contractor', () => {
  it('lets it change the settings and the reporting companies', async () => {
    expect(await change('main', { geofenceBufferM: 40 })).toBe(200);
    expect(await change('main', { requiredReporterOrgIds: [] })).toBe(200);
    expect(await mayChange('main')).toBe(true);
  });

  it('lets no consultant change them: it holds no right to edit the project', async () => {
    expect(await change('consultant', { geofenceBufferM: 41 })).toBe(404);
  });
});

describe('a project with two main contractors', () => {
  beforeAll(async () => {
    await secondIs('active');
    await signIn('second', second);
  });

  it.each(['main', 'second'])('lets %s read the settings and change none', async (who) => {
    expect(await mayChange(who)).toBe(false);
    expect((await read(who, 'site-settings/editable')).statusCode).toBe(200);
    expect(await change(who, { geofenceBufferM: 50 })).toBe(403);
    expect(await change(who, { requiredReporterOrgIds: [] })).toBe(403);
  });

  it('lets the client change them', async () => {
    expect(await mayChange('client')).toBe(true);
    expect(await change('client', { geofenceBufferM: 60 })).toBe(200);
    expect(await change('client', { requiredReporterOrgIds: [second.organisationId] })).toBe(200);
  });

  it('lets no consultant change them, nor a company role with no role on the project', async () => {
    expect(await change('consultant', { geofenceBufferM: 51 })).toBe(404);
    expect(await change('administrator', { geofenceBufferM: 52 })).toBe(404);
  });

  it('counts a suspended contractor no longer, and lets it change nothing', async () => {
    await secondIs('suspended');

    expect(await mayChange('second')).toBe(false);
    expect(await change('second', { geofenceBufferM: 70 })).toBe(403);
    expect(await change('main', { geofenceBufferM: 70 })).toBe(200);
  });

  it('gives the other contractor its settings back once the part of one has ended', async () => {
    await secondIs('removed');

    expect(await change('second', { geofenceBufferM: 80 })).toBe(404);
    expect(await mayChange('main')).toBe(true);
    expect(await change('main', { geofenceBufferM: 80 })).toBe(200);
  });

  it('counts no contractor whose seat was deleted', async () => {
    await secondIs('active');
    await run(`update participants set deleted_at = now() where id = $1`, [second.participantId]);

    expect(await change('main', { geofenceBufferM: 90 })).toBe(200);
  });
});
