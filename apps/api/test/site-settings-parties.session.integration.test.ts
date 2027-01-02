// Who may change what holds for the whole project, asked through real sessions: the host company
// and the client always, a contractor only while the project has one main contractor.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hasSeveralMainContractors } from '../src/modules/site/site-access.js';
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
/** Another project of the same installation, with a main contractor of its own. */
const OTHER_PROJECT = randomUUID();

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
const browsers: Record<string, Browser> = {};
const seated: Record<string, Person> = {};
let second: Person;
let database: ReturnType<MigratedPostgres['createAppDatabase']>;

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

/** The company that owns the installation: one at a time, or none. */
async function hostIs(person: Person | null): Promise<void> {
  const trigger = 'trigger organisations_tenant_owned_stays';
  await run(`alter table organisations disable ${trigger}`);
  await run(`update organisations set tenant_owned = false where tenant_id = $1`, [TENANT]);
  if (person !== null) {
    await run(`update organisations set tenant_owned = true where id = $1`, [
      person.organisationId,
    ]);
  }
  await run(`alter table organisations enable ${trigger}`);
}

/** A company role, with none on the project. */
async function makeAdministrator(person: Person): Promise<void> {
  await part(person, 'developer', null);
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
    ? response.json<{ mayChange: boolean }>().mayChange
    : response.statusCode;
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Villas', 'VIL')`, [
    OTHER_PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database);
  await part(await people.seat(OTHER_PROJECT), 'main_contractor', 'project_manager');
  const main = await people.seat(PROJECT);
  second = await people.seat(PROJECT);
  seated['main'] = main;
  const parties: Record<string, [string, string]> = {
    consultant: ['supervision_consultant', 'resident_engineer'],
    client: ['developer', 'developer_representative'],
    pmc: ['pmc', 'developer_representative'],
    costs: ['cost_consultant', 'developer_representative'],
  };
  await part(second, 'main_contractor', 'project_manager');
  for (const [who, [partyType, role]] of Object.entries(parties)) {
    const person = await people.seat(PROJECT);
    seated[who] = person;
    await part(person, partyType, role);
  }
  seated['administrator'] = await people.seat(PROJECT);
  // The role can be given only while the company is the host.
  await hostIs(seated['administrator']);
  await makeAdministrator(seated['administrator']);
  await hostIs(null);
  await run(`update participants set status = 'removed' where id = $1`, [second.participantId]);
  for (const [who, person] of Object.entries(seated)) await signIn(who, person);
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

  it('lets no consultant, project manager or cost consultant change them', async () => {
    for (const who of ['consultant', 'pmc', 'costs']) {
      expect(await mayChange(who), who).not.toBe(true);
      expect(await change(who, { geofenceBufferM: 41 }), who).toBeGreaterThanOrEqual(403);
    }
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

  it.each(['consultant', 'pmc', 'costs'])('lets %s change none', async (who) => {
    expect(await change(who, { geofenceBufferM: 51 })).toBe(403);
    expect(await change(who, { requiredReporterOrgIds: [] })).toBe(403);
  });

  it('lets nobody change them by a company role with no role on the project', async () => {
    await hostIs(seated['administrator'] ?? null);

    expect(await change('administrator', { geofenceBufferM: 52 })).toBe(404);
    await hostIs(null);
  });

  it.each([
    ['developer', 'client'],
    ['consultant', 'consultant'],
    ['project manager of the client', 'pmc'],
  ])('lets the people who lead the project for a %s host change them', async (_kind, who) => {
    await hostIs(seated[who] ?? null);

    expect(await mayChange(who)).toBe(true);
    expect(await change(who, { geofenceBufferM: 53 })).toBe(200);
    expect(await change(who, { requiredReporterOrgIds: [] })).toBe(200);
    expect(await change('main', { geofenceBufferM: 54 })).toBe(403);
    await hostIs(null);
    // No longer the host, only the client itself keeps the right.
    expect(await change(who, { geofenceBufferM: 55 })).toBe(who === 'client' ? 200 : 403);
  });

  it('keeps every appointment as it is while a change is counted and written', async () => {
    const attempt = database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
      await hasSeveralMainContractors(tx, PROJECT, { hold: true });
      const other = await fixture.adminPool.connect();
      try {
        await other.query(`set lock_timeout = '300ms'`);
        await expect(
          other.query(`update participants set status = 'suspended' where id = $1`, [
            second.participantId,
          ]),
        ).rejects.toThrow(/lock timeout/);
      } finally {
        await other.query('reset lock_timeout');
        other.release();
      }
    });

    await attempt;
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

  it('makes the write wait for an appointment that is changing, and judges what it became', async () => {
    const other = await fixture.adminPool.connect();
    try {
      await other.query('begin');
      await other.query(`update participants set status = 'active' where id = $1`, [
        second.participantId,
      ]);
      const answer = change('main', { geofenceBufferM: 85 });
      // The write holds the appointments, so it waits here. A write that only counts them would
      // answer at once, from what stood before.
      const waiting = vi.waitFor(
        async () => {
          const { rowCount } = await run(
            `select 1 from pg_stat_activity where usename = 'pm_app' and wait_event_type = 'Lock'`,
          );
          expect(rowCount).toBeGreaterThan(0);
        },
        { timeout: 10_000 },
      );
      await Promise.race([answer, waiting]);
      await other.query('commit');
      expect(await answer).toBe(403);
    } finally {
      await other.query('rollback');
      other.release();
      await secondIs('removed');
    }
  });

  it('counts no contractor whose seat was deleted', async () => {
    await secondIs('active');
    await run(`update participants set deleted_at = now() where id = $1`, [second.participantId]);

    expect(await change('main', { geofenceBufferM: 90 })).toBe(200);
  });
});
