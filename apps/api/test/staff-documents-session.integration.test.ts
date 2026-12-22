import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedStaffDocumentCatalogue } from '../src/modules/staff-documents/index.js';
import { Database } from '../src/platform/database/database.js';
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
 * The staff-document reference routes for a signed-in browser, so that the roles are the ones the
 * session source reads from the database and not ones a test hands the guard.
 */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = '/api/v1/compliance';
const LISTS = ['document-types', 'staff-roles', 'requirements'];

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

/** A host or guest person with these company roles and these roles on their project seat. */
async function person(options: {
  host?: boolean;
  company?: readonly string[];
  project?: readonly string[];
}): Promise<Person> {
  const made = await people.seat(PROJECT);
  const trigger = 'trigger organisations_tenant_owned_stays';
  if (options.host === true) {
    await run(`alter table organisations disable ${trigger}`, []);
    await run(`update organisations set tenant_owned = (id = $1)`, [made.organisationId]);
    await run(`alter table organisations enable ${trigger}`, []);
  }
  await run(
    `delete from project_member_roles where project_member_id in
       (select id from project_members where user_id = $1)`,
    [made.userId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key)
     select m.tenant_id, m.id, role from project_members m, unnest($2::text[]) role
      where m.user_id = $1`,
    [made.userId, options.project ?? []],
  );
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, role from memberships, unnest($2::text[]) role where user_id = $1`,
    [made.userId, options.company ?? []],
  );
  return made;
}

async function signedIn(who: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(who.subject);
  return browser;
}

const read = async (browser: Browser, path: string) =>
  (await browser.request('GET', `${BASE}/${path}`)).statusCode;

const write = (
  browser: Browser,
  method: 'POST' | 'PUT',
  path: string,
  body: object,
  etag = '"v1"',
) =>
  browser.request(
    method,
    `${BASE}/${path}`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      ...(method === 'POST' ? { 'idempotency-key': `"${randomUUID()}"` } : { 'if-match': etag }),
    },
    undefined,
    body,
  );

const newType = () => ({
  code: `site_pass_${randomUUID().slice(0, 8).replaceAll('-', '')}`,
  nameEn: 'Site pass',
  nameAr: 'تصريح موقع',
  subjectKind: 'person',
  domain: 'competency',
  statusCategory: 'competency',
  sensitivity: 'S2',
  health: false,
  hasNumber: false,
  numberRequired: false,
  hasExpiry: true,
  defaultAlertOffsetsDays: [30],
  alertAudience: ['hr_officer'],
  emirateProfile: 'any',
  legalBasis: 'practice',
});

const settings = {
  defaultAlertOffsetsDays: [60, 30],
  expiredRepeatDays: 7,
  statusStaleAfterHours: 24,
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  const provisioning = new Database(fixture.adminPool, 10_000, { requireRestrictedRole: false });
  await provisioning.withTenant(TENANT, (tx) => seedStaffDocumentCatalogue(tx, TENANT));
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the reference lists for a signed-in person', () => {
  it('opens every list to a role held on a project seat', async () => {
    const browser = await signedIn(await person({ project: ['project_manager'] }));

    for (const list of LISTS) expect([list, await read(browser, list)]).toEqual([list, 200]);
  });

  it('gives a person without any role the type names only', async () => {
    const browser = await signedIn(await person({}));

    expect(await read(browser, 'document-types')).toBe(200);
    expect(await read(browser, 'staff-roles')).toBe(403);
    expect(await read(browser, 'requirements')).toBe(403);
  });

  it("opens them to a guest company's administrator, who holds no seat role", async () => {
    const browser = await signedIn(await person({ company: ['organisation_admin'] }));

    for (const list of LISTS) expect([list, await read(browser, list)]).toEqual([list, 200]);
  });
});

describe('the installation-wide writes for a signed-in person', () => {
  it("lets the host's administrator add a type, a requirement and the settings", async () => {
    const browser = await signedIn(await person({ host: true, company: ['tenant_admin'] }));

    const type = await write(browser, 'POST', 'document-types', newType());
    expect(type.statusCode).toBe(201);
    const requirement = await write(browser, 'POST', 'requirements', {
      staffRoleId: null,
      documentTypeId: type.json<{ id: string }>().id,
      severity: 'advisory',
      emirateProfile: 'any',
      appliesToRegime: 'any',
    });
    expect(requirement.statusCode).toBe(201);
    const current = await browser.request('GET', `${BASE}/settings`);
    expect(current.statusCode).toBe(200);
    const saved = await write(browser, 'PUT', 'settings', settings, current.headers.etag);
    expect(saved.statusCode).toBe(200);
  });

  it.each([
    ["a guest company's administrator", { company: ['organisation_admin'] }, 403, 404],
    [
      "the host's organisation administrator",
      { host: true, company: ['organisation_admin'] },
      403,
      404,
    ],
    ['a project manager', { project: ['project_manager'] }, 404, 404],
  ] as const)('refuses %s', async (_who, roles, typeStatus, settingsStatus) => {
    const browser = await signedIn(await person(roles));

    expect((await write(browser, 'POST', 'document-types', newType())).statusCode).toBe(typeStatus);
    expect((await write(browser, 'PUT', 'settings', settings)).statusCode).toBe(settingsStatus);
  });
});
