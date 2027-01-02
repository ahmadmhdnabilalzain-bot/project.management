import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CompanyMember } from '../src/modules/tenancy/company-role.contract.js';
import type { MemberList } from '@pm/contracts';
import { UserService } from '../src/modules/tenancy/services/user.service.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { delay } from './support/races.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * The staff roles of a company through real sign-ins, so that the company, its appointments and
 * its roles are the ones the session source reads from the database.
 */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
let host: Person;

const TENANT = randomUUID();
const PROJECT = randomUUID();

const run = <Row extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => fixture.adminPool.query<Row>(text, values);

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
  host = await people.seat(PROJECT);
  await run(`update organisations set tenant_owned = true where id = $1`, [host.organisationId]);
  await grant(host.userId, 'organisation_admin');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const grant = (userId: string, role: string) =>
  run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, $2 from memberships where user_id = $1`,
    [userId, role],
  );

/** A company of its own, seated on the project, whose person administers it. */
async function administrator(partyType = 'main_contractor'): Promise<Person> {
  const made = await people.seat(PROJECT);
  if (partyType !== 'main_contractor') {
    await run(`update organisations set party_types = array[$2] where id = $1`, [
      made.organisationId,
      partyType,
    ]);
  }
  await grant(made.userId, 'organisation_admin');
  return made;
}

/** A second person of a company: a member with a sign-in and no seat on any project. */
async function colleague(organisationId: string) {
  const identityId = randomUUID();
  const userId = randomUUID();
  const subject = randomUUID();
  await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
    identityId,
    ISSUER,
    subject,
  ]);
  await run(
    `insert into users (id, tenant_id, identity_id, display_name, locale) values ($1, $2, $3, 'Colleague', 'en')`,
    [userId, TENANT, identityId],
  );
  await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
    identityId,
    TENANT,
  ]);
  const { rows } = await run<{ id: string }>(
    `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3) returning id`,
    [TENANT, userId, organisationId],
  );
  return { userId, subject, membershipId: rows[0]?.id ?? '' };
}

async function waitForLockWaiters(count: number): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const { rows } = await run<{ waiting: number }>(
      `select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock'`,
    );
    if ((rows[0]?.waiting ?? 0) >= count) return;
    await delay(25);
  }
  throw new Error('The requests never waited for the member.');
}

const membershipOf = async (userId: string) =>
  (await run<{ id: string }>(`select id from memberships where user_id = $1`, [userId])).rows[0]
    ?.id ?? '';

/** A second appointment of the same company, on another project. */
async function appointAlso(who: Person, status: string) {
  const project = randomUUID();
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Second')`, [
    project,
    TENANT,
  ]);
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, 'main_contractor', $4)`,
    [TENANT, project, who.organisationId, status],
  );
}

const appoint = (who: Person, status: string) =>
  run(`update participants set status = $2 where organisation_id = $1`, [
    who.organisationId,
    status,
  ]);

async function signedIn(who: { subject: string }): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(who.subject);
  return browser;
}

const members = (organisationId: string) => `/api/v1/organisations/${organisationId}/members`;
const rolesPath = (organisationId: string, membershipId: string) =>
  `${members(organisationId)}/${membershipId}/company-roles`;

const headers = (etag: string | undefined, key: string | undefined) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  ...(etag === undefined ? {} : { 'if-match': etag }),
  ...(key === undefined ? {} : { 'idempotency-key': key }),
});
const newKey = () => `"${randomUUID()}"`;

const add = (
  browser: Browser,
  organisationId: string,
  membershipId: string,
  roleKey: string,
  version = 1,
  key: string | undefined = newKey(),
) =>
  browser.request(
    'POST',
    rolesPath(organisationId, membershipId),
    headers(`"${String(version)}"`, key),
    undefined,
    { roleKey },
  );

const take = (
  browser: Browser,
  organisationId: string,
  membershipId: string,
  roleKey: string,
  version: number,
) =>
  browser.request(
    'DELETE',
    `${rolesPath(organisationId, membershipId)}/${roleKey}`,
    headers(`"${String(version)}"`, undefined),
  );

const list = async (browser: Browser, organisationId: string, query = '') =>
  browser.request('GET', `/api/v1/companies/${organisationId}/members${query}`);

const companyPermissions = async (browser: Browser) =>
  (await browser.request('GET', '/api/auth/session')).json<{
    user: { companyPermissions: string[] };
  }>().user.companyPermissions;

const rolesOf = async (membershipId: string) =>
  (
    await run<{ role_key: string }>(
      `select role_key from organisation_member_roles where membership_id = $1 order by role_key`,
      [membershipId],
    )
  ).rows.map((row) => row.role_key);

const audited = async (membershipId: string) =>
  (
    await run<{ action: string; actor_id: string }>(
      `select action, actor_id from audit_event where record_id = $1 order by seq`,
      [membershipId],
    )
  ).rows;

/** The three routes, for a caller who should find none of them. */
async function statuses(browser: Browser, organisationId: string, membershipId: string) {
  return [
    (await list(browser, organisationId)).statusCode,
    (await add(browser, organisationId, membershipId, 'hr_officer')).statusCode,
    (await take(browser, organisationId, membershipId, 'hr_officer', 1)).statusCode,
  ];
}

describe.each([
  ['the host company', () => Promise.resolve(host)],
  ['a guest company with an active appointment', () => administrator()],
])('the administrator of %s', (_name, make) => {
  it('appoints and removes a staff role of a colleague, each with an audit entry', async () => {
    const admin = await make();
    const other = await colleague(admin.organisationId);
    const browser = await signedIn(admin);
    const theirs = await signedIn(other);
    expect(await companyPermissions(theirs)).not.toContain('person_document:view');

    const added = await add(browser, admin.organisationId, other.membershipId, 'hr_officer');

    expect(added.statusCode, added.body).toBe(201);
    expect(added.json<CompanyMember>()).toMatchObject({
      companyRoles: ['hr_officer'],
      rowVersion: 2,
    });
    expect(added.headers.etag).toBe('"2"');
    expect(await companyPermissions(theirs)).toContain('person_document:view');
    // A company role also reads the shared lists of its job, with no seat on any project.
    expect((await theirs.request('GET', '/api/v1/compliance/requirements')).statusCode).toBe(200);

    const removed = await take(browser, admin.organisationId, other.membershipId, 'hr_officer', 2);

    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json<CompanyMember>()).toMatchObject({ companyRoles: [], rowVersion: 3 });
    expect(await companyPermissions(theirs)).not.toContain('person_document:view');
    expect(await audited(other.membershipId)).toEqual([
      { action: 'company_role.appointed', actor_id: admin.userId },
      { action: 'company_role.removed', actor_id: admin.userId },
    ]);
  });
});

/** The jobs with the company's own books (company-accounts design §8). */
describe.each([
  ['finance_manager', 'main_contractor'],
  ['developer_finance', 'developer'],
  ['consultant_finance', 'lead_consultant'],
  ['tax_officer', 'developer'],
] as const)('the finance role %s', (role, partyType) => {
  it('is given and taken by the own administrator, and opens the own books', async () => {
    const admin = await administrator(partyType);
    const other = await colleague(admin.organisationId);
    const browser = await signedIn(admin);
    const theirs = await signedIn(other);
    expect(await companyPermissions(theirs)).not.toContain('journal:view');

    const added = await add(browser, admin.organisationId, other.membershipId, role);

    expect(added.statusCode, added.body).toBe(201);
    expect(added.json<CompanyMember>().companyRoles).toEqual([role]);
    expect(await companyPermissions(theirs)).toContain('journal:view');
    // A money role is never given by the administrator alone: they hold no books themselves.
    expect(await companyPermissions(browser)).not.toContain('journal:view');

    const removed = await take(browser, admin.organisationId, other.membershipId, role, 2);

    expect(removed.statusCode, removed.body).toBe(200);
    expect(await companyPermissions(theirs)).not.toContain('journal:view');
  });

  it('is never given by the host to a person of a guest', async () => {
    const admin = await administrator(partyType);
    const other = await colleague(admin.organisationId);
    await grant(host.userId, 'tenant_admin');
    const browser = await signedIn(host);

    const response = await add(browser, admin.organisationId, other.membershipId, role);

    expect(response.statusCode, response.body).toBe(404);
    expect(await rolesOf(other.membershipId)).toEqual([]);
    await run(`delete from organisation_member_roles where role_key = 'tenant_admin'`);
  });

  it('is never given to oneself, and is refused where it opens nothing', async () => {
    const admin = await administrator(partyType);
    const own = await membershipOf(admin.userId);
    const browser = await signedIn(admin);

    expect((await add(browser, admin.organisationId, own, role)).statusCode).toBe(403);
    const lab = await administrator('testing_lab');
    const theirs = await colleague(lab.organisationId);
    const refused = await add(await signedIn(lab), lab.organisationId, theirs.membershipId, role);
    expect(refused.statusCode, refused.body).toBe(422);
    expect(await rolesOf(own)).toEqual(['organisation_admin']);
  });

  it('leaves with the member, and the database holds the membership until it has', async () => {
    const admin = await administrator(partyType);
    const other = await colleague(admin.organisationId);
    await grant(other.userId, role);

    await expect(
      run(`update memberships set status = 'inactive' where id = $1`, [other.membershipId]),
    ).rejects.toMatchObject({ constraint: 'memberships_staff_roles_first' });
    await app.app
      .get(UserService)
      .removeUser({ tenantId: TENANT, actorUserId: admin.userId }, other.userId);
    expect(await rolesOf(other.membershipId)).toEqual([]);
  });
});

describe('the company roles of a guest', () => {
  async function officeWithAnOfficer() {
    const admin = await administrator();
    const officer = await colleague(admin.organisationId);
    await grant(officer.userId, 'hr_officer');
    return { admin, officer };
  }

  it.each(['removed', 'invited'])('count for nothing while it is %s', async (status) => {
    const { admin, officer } = await officeWithAnOfficer();
    await appoint(admin, status);
    const browser = await signedIn(admin);

    // Refused for the caller's own company, with what is missing; nothing about any other.
    expect(await statuses(browser, admin.organisationId, officer.membershipId)).toEqual([
      403, 403, 403,
    ]);
    expect(await companyPermissions(await signedIn(officer))).toEqual([]);
    expect(await rolesOf(officer.membershipId)).toEqual(['hr_officer']);
  });

  it('count while one appointment is active, whatever another one is', async () => {
    const { admin, officer } = await officeWithAnOfficer();
    await appointAlso(admin, 'suspended');
    const browser = await signedIn(admin);

    const added = await add(browser, admin.organisationId, officer.membershipId, 'timekeeper_hr');

    expect(added.statusCode, added.body).toBe(201);
  });

  it('give nothing new while every appointment is suspended', async () => {
    const { admin, officer } = await officeWithAnOfficer();
    await appointAlso(admin, 'suspended');
    await appoint(admin, 'suspended');
    const browser = await signedIn(admin);

    const added = await add(browser, admin.organisationId, officer.membershipId, 'timekeeper_hr');

    expect(added.statusCode, added.body).toBe(403);
    expect(await rolesOf(officer.membershipId)).toEqual(['hr_officer']);
  });

  it('can still be taken away while it is suspended, by the administrator alone', async () => {
    const { admin, officer } = await officeWithAnOfficer();
    await appoint(admin, 'suspended');
    const theirs = await signedIn(officer);
    const refused = await take(theirs, admin.organisationId, officer.membershipId, 'hr_officer', 1);
    expect(refused.statusCode, refused.body).toBe(403);
    const browser = await signedIn(admin);

    const taken = await take(browser, admin.organisationId, officer.membershipId, 'hr_officer', 1);

    expect(taken.statusCode, taken.body).toBe(200);
    expect(await companyPermissions(theirs)).not.toContain('person_document:view');
    expect(await audited(officer.membershipId)).toEqual([
      { action: 'company_role.removed', actor_id: admin.userId },
    ]);
  });

  it('are read only while it is suspended', async () => {
    const { admin, officer } = await officeWithAnOfficer();
    await appoint(admin, 'suspended');
    const browser = await signedIn(admin);

    expect((await list(browser, admin.organisationId)).statusCode).toBe(200);
    const added = await add(browser, admin.organisationId, officer.membershipId, 'timekeeper_hr');
    expect(added.statusCode).toBe(403);
    // An officer with no seat of their own is suspended with the company.
    const held = await companyPermissions(await signedIn(officer));
    expect(held).toContain('person_document:view');
    expect(held).not.toContain('person_document:create');
  });
});

describe('who finds nothing', () => {
  it('another company, through either path', async () => {
    const admin = await administrator();
    const stranger = await administrator();
    const theirs = await membershipOf(stranger.userId);
    await grant(stranger.userId, 'hr_officer');
    const browser = await signedIn(admin);

    expect(await statuses(browser, stranger.organisationId, theirs)).toEqual([404, 404, 404]);
    const underOwnPath = [
      (await add(browser, admin.organisationId, theirs, 'timekeeper_hr')).statusCode,
      (await take(browser, admin.organisationId, theirs, 'hr_officer', 1)).statusCode,
    ];
    expect(underOwnPath).toEqual([404, 404]);
    expect(await rolesOf(theirs)).toEqual(['hr_officer', 'organisation_admin']);
    const listed = (await list(browser, admin.organisationId)).json<MemberList>();
    expect(listed.data.map((member) => member.userId)).toEqual([admin.userId]);
  });

  it.each(['project_manager', 'hr_officer', 'timekeeper_hr'])(
    'a %s seat on a project, with no company role',
    async (role) => {
      const who = await people.seat(PROJECT);
      await run(
        `update project_member_roles set role_key = $2 where project_member_id in
           (select id from project_members where user_id = $1)`,
        [who.userId, role],
      );
      const other = await colleague(who.organisationId);
      const browser = await signedIn(who);

      expect(await statuses(browser, who.organisationId, other.membershipId)).toEqual([
        404, 404, 404,
      ]);
      expect(await companyPermissions(browser)).not.toContain('person_document:view');
    },
  );

  it('an officer, who holds the job but does not give it', async () => {
    const admin = await administrator();
    const officer = await colleague(admin.organisationId);
    await grant(officer.userId, 'hr_officer');
    const browser = await signedIn(officer);

    expect(
      (await add(browser, admin.organisationId, officer.membershipId, 'timekeeper_hr')).statusCode,
    ).toBe(404);
  });
});

describe('what the route never does', () => {
  it.each(['organisation_admin', 'tenant_admin', 'read_only_auditor', 'site_engineer'])(
    'gives or takes %s',
    async (role) => {
      const admin = await administrator();
      const own = await membershipOf(admin.userId);
      const browser = await signedIn(admin);

      expect((await add(browser, admin.organisationId, own, role)).statusCode).toBe(400);
      expect((await take(browser, admin.organisationId, own, role, 1)).statusCode).toBe(400);
      expect(await rolesOf(own)).toEqual(['organisation_admin']);
    },
  );

  it('gives a role that would grant nothing in a company of that type', async () => {
    const admin = await administrator('developer');
    const other = await colleague(admin.organisationId);

    const response = await add(
      await signedIn(admin),
      admin.organisationId,
      other.membershipId,
      'hr_officer',
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(await rolesOf(other.membershipId)).toEqual([]);
  });

  it('gives a role to a member who is not active', async () => {
    const admin = await administrator();
    const other = await colleague(admin.organisationId);
    await run(`update memberships set status = 'inactive' where id = $1`, [other.membershipId]);

    const response = await add(
      await signedIn(admin),
      admin.organisationId,
      other.membershipId,
      'hr_officer',
    );

    expect(response.statusCode, response.body).toBe(422);
  });
});

describe('the write rules', () => {
  it('asks for If-Match and an Idempotency-Key, and refuses a stale version', async () => {
    const admin = await administrator();
    const other = await colleague(admin.organisationId);
    const browser = await signedIn(admin);
    const url = rolesPath(admin.organisationId, other.membershipId);
    const body = { roleKey: 'hr_officer' };

    const withoutMatch = await browser.request(
      'POST',
      url,
      headers(undefined, newKey()),
      undefined,
      body,
    );
    const withoutKey = await browser.request(
      'POST',
      url,
      headers('"1"', undefined),
      undefined,
      body,
    );
    const stale = await add(browser, admin.organisationId, other.membershipId, 'hr_officer', 9);
    const removeWithoutMatch = await browser.request(
      'DELETE',
      `${url}/hr_officer`,
      headers(undefined, undefined),
    );

    expect([withoutMatch, withoutKey, stale, removeWithoutMatch].map((r) => r.statusCode)).toEqual([
      428, 400, 409, 428,
    ]);
    expect(await rolesOf(other.membershipId)).toEqual([]);
    expect(await audited(other.membershipId)).toEqual([]);
  });

  it('answers a repeated request once, and refuses a second role of the same kind', async () => {
    const admin = await administrator();
    const other = await colleague(admin.organisationId);
    const browser = await signedIn(admin);
    const key = newKey();

    const first = await add(
      browser,
      admin.organisationId,
      other.membershipId,
      'hr_officer',
      1,
      key,
    );
    const again = await add(
      browser,
      admin.organisationId,
      other.membershipId,
      'hr_officer',
      1,
      key,
    );
    const twice = await add(browser, admin.organisationId, other.membershipId, 'hr_officer', 2);
    const notHeld = await take(
      browser,
      admin.organisationId,
      other.membershipId,
      'timekeeper_hr',
      2,
    );

    expect([first, again, twice, notHeld].map((r) => r.statusCode)).toEqual([201, 201, 409, 404]);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.headers.etag).toBe('"2"');
    expect(await audited(other.membershipId)).toHaveLength(1);
  });

  it('lets nobody give themselves a role, and lets them give one up', async () => {
    const admin = await administrator();
    const own = await membershipOf(admin.userId);
    const browser = await signedIn(admin);

    const taken = await add(browser, admin.organisationId, own, 'hr_officer');

    expect(taken.statusCode, taken.body).toBe(403);
    expect(taken.json()).toMatchObject({
      code: 'OWN_ROLE',
      detail: 'Nobody gives themselves a role. Ask another administrator, or appoint a colleague.',
    });
    expect(await rolesOf(own)).toEqual(['organisation_admin']);
    expect(await audited(own)).toEqual([]);

    await grant(admin.userId, 'hr_officer');
    const givenUp = await take(browser, admin.organisationId, own, 'hr_officer', 1);
    expect(givenUp.statusCode, givenUp.body).toBe(200);
  });

  it('takes two changes of one member one after the other', async () => {
    const admin = await administrator();
    const other = await colleague(admin.organisationId);
    const browser = await signedIn(admin);
    const holder = await fixture.adminPool.connect();
    await holder.query('begin');
    await holder.query(`select 1 from memberships where id = $1 for update`, [other.membershipId]);

    // Both are sent with the version they read, and held at the member until both wait there.
    const both = Promise.all(
      ['hr_officer', 'timekeeper_hr'].map((role) =>
        add(browser, admin.organisationId, other.membershipId, role),
      ),
    );
    try {
      await waitForLockWaiters(2);
    } finally {
      await holder.query('commit');
      holder.release();
    }

    expect((await both).map((response) => response.statusCode).sort()).toEqual([201, 409]);
    expect(await rolesOf(other.membershipId)).toHaveLength(1);
    expect(await audited(other.membershipId)).toHaveLength(1);
  });

  it('pages through the members of the company only', async () => {
    const admin = await administrator();
    const other = await colleague(admin.organisationId);
    const browser = await signedIn(admin);

    const first = (await list(browser, admin.organisationId, '?limit=1')).json<MemberList>();
    const cursor = first.page.nextCursor ?? '';
    const second = (
      await list(browser, admin.organisationId, `?limit=1&cursor=${encodeURIComponent(cursor)}`)
    ).json<MemberList>();

    const seen = [...first.data, ...second.data].map((member) => member.userId);
    expect(seen.sort()).toEqual([admin.userId, other.userId].sort());
    expect(second.page.nextCursor).toBeNull();
  });
});

describe('a member who leaves', () => {
  async function officer() {
    const admin = await administrator();
    const other = await colleague(admin.organisationId);
    await grant(other.userId, 'hr_officer');
    return { admin, other };
  }

  it('takes no staff role with them, on the record', async () => {
    const { admin, other } = await officer();

    await app.app
      .get(UserService)
      .removeUser({ tenantId: TENANT, actorUserId: admin.userId }, other.userId);

    expect(await rolesOf(other.membershipId)).toEqual([]);
    expect(await audited(other.membershipId)).toEqual([
      { action: 'company_role.removed', actor_id: admin.userId },
    ]);
  });

  it.each([`status = 'inactive'`, 'deleted_at = now()'])(
    'is not ended by %s while holding a staff role',
    async (change) => {
      const { other } = await officer();
      const end = () => run(`update memberships set ${change} where id = $1`, [other.membershipId]);

      await expect(end()).rejects.toMatchObject({ constraint: 'memberships_staff_roles_first' });
      await run(`delete from organisation_member_roles where membership_id = $1`, [
        other.membershipId,
      ]);
      await expect(end()).resolves.toBeDefined();
    },
  );
});

describe('GET /api/health/details', () => {
  const details = (browser: Browser) => browser.request('GET', '/api/health/details');

  it('answers the administrator of the host, signed in, with no project chosen', async () => {
    await grant(host.userId, 'tenant_admin');

    const response = await details(await signedIn(host));

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<{ service: string }>().service).toBe('api');
  });

  it('refuses the administrator of another company, and says nothing', async () => {
    const other = await administrator();

    const response = await details(await signedIn(other));

    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('commit');
  });
});
