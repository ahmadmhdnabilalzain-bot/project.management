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
const SECOND_PROJECT = randomUUID();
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
    // Two statements: the one-host index is checked row by row.
    await run(`update organisations set tenant_owned = false where tenant_owned`, []);
    await run(`update organisations set tenant_owned = true where id = $1`, [made.organisationId]);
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
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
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
  await run(
    `insert into projects (id, tenant_id, name) values ($1, $3, 'Tower'), ($2, $3, 'Mall')`,
    [PROJECT, SECOND_PROJECT, TENANT],
  );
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

  it("opens every list to the host's tenant administrator, who holds no seat role", async () => {
    const browser = await signedIn(await person({ host: true, company: ['tenant_admin'] }));

    for (const list of LISTS) expect([list, await read(browser, list)]).toEqual([list, 200]);
  });

  // The timekeeper adds a person by job, so the list of job names must open to them.
  it('opens every list to a timekeeper, who holds the role in the company', async () => {
    const browser = await signedIn(await person({ company: ['timekeeper_hr'] }));

    for (const list of LISTS) expect([list, await read(browser, list)]).toEqual([list, 200]);
  });

  // The matrix gives the auditor no `document_requirement:view`: the type names are all they read.
  it("gives the host's auditor the type names only", async () => {
    const browser = await signedIn(await person({ host: true, company: ['read_only_auditor'] }));

    expect(await read(browser, 'document-types')).toBe(200);
    expect(await read(browser, 'staff-roles')).toBe(403);
    expect(await read(browser, 'requirements')).toBe(403);
  });

  it("opens them to a guest company's administrator, who holds no seat role", async () => {
    const browser = await signedIn(await person({ company: ['organisation_admin'] }));

    for (const list of LISTS) expect([list, await read(browser, list)]).toEqual([list, 200]);
  });
});

describe('a person with seats in two companies', () => {
  it('reads with the seats of the chosen company only', async () => {
    const who = await person({});
    const second = await people.secondCompany(who, SECOND_PROJECT);
    const browser = await signedIn(who);
    const choose = async (organisationId: string) =>
      (await browser.csrfJson('POST', '/api/auth/organisation', { organisationId })).statusCode;

    expect(await choose(who.organisationId)).toBe(200);
    expect(await read(browser, 'requirements')).toBe(403);

    expect(await choose(second)).toBe(200);
    expect(await read(browser, 'requirements')).toBe(200);
  });
});

describe('a seat or a membership that gives no access', () => {
  const participant = (set: string) => (who: Person) =>
    run(`update participants set ${set} where id = $1`, [who.participantId]);
  const membership = (set: string) => (who: Person) =>
    run(`update memberships set ${set} where user_id = $1`, [who.userId]);

  it.each([
    ['a removed participant', participant(`status = 'removed'`)],
    ['an invited participant', participant(`status = 'invited'`)],
    ['a deleted participant', participant(`deleted_at = now()`)],
    ['an inactive membership', membership(`status = 'inactive'`)],
    ['a deleted membership', membership(`deleted_at = now()`)],
  ])('lends no role: %s', async (_what, end) => {
    const who = await person({ project: ['project_manager'] });
    const browser = await signedIn(who);
    expect(await read(browser, 'requirements')).toBe(200);

    await end(who);

    expect(await read(browser, 'requirements')).toBe(403);
  });
});

describe('a write by someone who can read the list but may not change it', () => {
  const rowOf = async (table: string) => {
    const { rows } = await fixture.adminPool.query<{ id: string }>(
      `select id from ${table} where tenant_id = $1 order by id limit 1`,
      [TENANT],
    );
    return rows[0]?.id ?? '';
  };
  const statuses = async (browser: Browser) => {
    const type = await rowOf('document_type');
    const requirement = await rowOf('document_requirement');
    const calls = [
      ['POST', 'document-types', newType()],
      ['PATCH', `document-types/${type}`, { nameEn: 'Other' }],
      ['POST', 'requirements', {}],
      ['PATCH', `requirements/${requirement}`, { severity: 'advisory' }],
      ['DELETE', `requirements/${requirement}`, {}],
    ] as const;
    const found: number[] = [];
    for (const [method, path, body] of calls) {
      found.push((await write(browser, method, path, body)).statusCode);
    }
    return found;
  };

  it.each(['project_manager', 'hr_officer', 'hse_manager'])(
    'answers 403 to a %s, who gets 200 on the reads',
    async (role) => {
      const browser = await signedIn(await person({ project: [role] }));

      expect(await read(browser, 'document-types')).toBe(200);
      expect(await read(browser, 'requirements')).toBe(200);
      expect(await statuses(browser)).toEqual([403, 403, 403, 403, 403]);
    },
  );

  it('answers 403 on the types and 404 on the matrix to a host member without a role', async () => {
    const browser = await signedIn(await person({ host: true }));

    expect(await read(browser, 'document-types')).toBe(200);
    expect(await read(browser, 'requirements')).toBe(403);
    expect(await statuses(browser)).toEqual([403, 403, 404, 404, 404]);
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
    // They read the types, so a refused write is a 403; they see no settings, so those stay hidden.
    ['a project manager', { project: ['project_manager'] }, 403, 404],
  ] as const)('refuses %s', async (_who, roles, typeStatus, settingsStatus) => {
    const browser = await signedIn(await person(roles));

    expect((await write(browser, 'POST', 'document-types', newType())).statusCode).toBe(typeStatus);
    expect((await write(browser, 'PUT', 'settings', settings)).statusCode).toBe(settingsStatus);
  });
});
