import { randomUUID } from 'node:crypto';
import { decide, type Principal, ROLE_GRANTS } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParticipationRepository } from '../src/modules/auth-session/repositories/participation.repository.js';
import { SessionPrincipalSource } from '../src/modules/auth-session/services/session-principal-source.js';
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
import { unsafeUserRoutes } from './support/unsafe-routes.js';

/** A signed-in browser on a business route, against the real tables and row-level security. */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;

const TENANT = randomUUID();
const OTHER_TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const FOREIGN_PROJECT = randomUUID();

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
const devicesOf = (projectId: string) => `/api/v1/projects/${projectId}/attendance-devices`;

interface Person {
  readonly userId: string;
  readonly participantId: string;
  readonly subject: string;
}

/** A contractor project manager seated on `PROJECT`, linked to a sign-in. */
/** The principals the session source puts on each request, as the guard receives them. */
function capturePrincipals(): { latest: () => Principal; restore: () => void } {
  const spy = vi.spyOn(SessionPrincipalSource.prototype, 'authenticate');
  return {
    latest: () => {
      const principal = spy.mock.calls.at(-1)?.[0].principal;
      if (principal === undefined) throw new Error('no principal was built');
      return principal;
    },
    restore: () => {
      spy.mockRestore();
    },
  };
}

async function seat(): Promise<Person> {
  const identityId = randomUUID();
  const userId = randomUUID();
  const participantId = randomUUID();
  const memberId = randomUUID();
  const organisationId = randomUUID();
  const subject = randomUUID();
  await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
    identityId,
    ISSUER,
    subject,
  ]);
  await run(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, 'Person')`,
    [userId, TENANT, identityId],
  );
  await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
    identityId,
    TENANT,
  ]);
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Org', '{main_contractor}')`,
    [organisationId, TENANT],
  );
  await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
    TENANT,
    userId,
    organisationId,
  ]);
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, $4, 'main_contractor', 'active')`,
    [participantId, TENANT, PROJECT, organisationId],
  );
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4, $5)`,
    [memberId, TENANT, PROJECT, userId, participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, 'project_manager')`,
    [TENANT, memberId],
  );
  return { userId, participantId, subject };
}

async function seatElsewhere(person: Person): Promise<void> {
  const participantId = randomUUID();
  const memberId = randomUUID();
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
     select $1, tenant_id, $2, organisation_id, party_type, 'active' from participants where id = $3`,
    [participantId, OTHER_PROJECT, person.participantId],
  );
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4, $5)`,
    [memberId, TENANT, OTHER_PROJECT, person.userId, participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, 'project_manager')`,
    [TENANT, memberId],
  );
}

async function signedIn(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host'), ($2, 'Other')`, [
    TENANT,
    OTHER_TENANT,
  ]);
  await run(
    `insert into projects (id, tenant_id, name) values ($1, $2, 'Tower'), ($3, $2, 'Mall'), ($4, $5, 'Foreign')`,
    [PROJECT, TENANT, OTHER_PROJECT, FOREIGN_PROJECT, OTHER_TENANT],
  );
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a session on a project route', () => {
  it('reaches the route with the rights of the seat', async () => {
    const browser = await signedIn(await seat());

    const response = await browser.request('GET', devicesOf(PROJECT));

    expect(response.statusCode, response.body).toBe(200);
  });

  it.each([
    ['a project with no seat', OTHER_PROJECT],
    ['a project of another tenant', FOREIGN_PROJECT],
    ['an unknown project', randomUUID()],
    ['a malformed project id', 'not-a-uuid'],
  ])('answers 404 for %s', async (_label, projectId) => {
    const browser = await signedIn(await seat());

    expect((await browser.request('GET', devicesOf(projectId))).statusCode).toBe(404);
  });

  it.each([
    ['the participant is removed', `update participants set status = 'removed' where id = $1`],
    [
      'the seat is removed',
      `update project_members set deleted_at = now() where participant_id = $1`,
    ],
  ])('answers 404 once %s, without a new sign-in', async (_label, statement) => {
    const person = await seat();
    const browser = await signedIn(person);
    await run(statement, [person.participantId]);

    expect((await browser.request('GET', devicesOf(PROJECT))).statusCode).toBe(404);
  });

  it('lets a suspended participant read', async () => {
    const person = await seat();
    const browser = await signedIn(person);
    await run(`update participants set status = 'suspended' where id = $1`, [person.participantId]);

    expect((await browser.request('GET', devicesOf(PROJECT))).statusCode).toBe(200);
  });

  it('refuses every unsafe route of the application to a suspended participant', async () => {
    const person = await seat();
    const browser = await signedIn(person);
    await run(`update participants set status = 'suspended' where id = $1`, [person.participantId]);
    const routes = unsafeUserRoutes(app.app);
    expect(routes.length).toBeGreaterThan(5);

    for (const { method, path } of routes) {
      const url = path.replace(':projectId', PROJECT).replace(/:[A-Za-z]+/g, randomUUID());
      const response = await browser.request(method, url, { 'x-pm-csrf': '1', origin: ORIGIN });
      expect(response.statusCode, `${method} ${path}: ${response.body}`).toBe(403);
      expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('takes one seat away without touching the seat on another project', async () => {
    const person = await seat();
    await seatElsewhere(person);
    const browser = await signedIn(person);
    await run(`update project_members set deleted_at = now() where participant_id = $1`, [
      person.participantId,
    ]);

    expect((await browser.request('GET', devicesOf(PROJECT))).statusCode).toBe(404);
    expect((await browser.request('GET', devicesOf(OTHER_PROJECT))).statusCode).toBe(200);
  });

  it('answers 503, not 401, while the session store is down, and keeps the session', async () => {
    const browser = await signedIn(await seat());
    app.store.failWith(new Error('connect ECONNREFUSED'));

    const during = await browser.request('GET', devicesOf(PROJECT));
    app.store.failWith(null);
    const after = await browser.request('GET', devicesOf(PROJECT));

    expect(during.statusCode, during.body).toBe(503);
    expect(after.statusCode).toBe(200);
  });

  it('answers 503, not 401, while the database is down, and keeps the session', async () => {
    const browser = await signedIn(await seat());
    const down = vi
      .spyOn(database, 'withTenant')
      .mockRejectedValue(
        Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      );

    const during = await browser.request('GET', devicesOf(PROJECT));
    down.mockRestore();
    const after = await browser.request('GET', devicesOf(PROJECT));

    expect(during.statusCode, during.body).toBe(503);
    expect(after.statusCode).toBe(200);
  });

  it('keeps a role on its building when the building is renamed', async () => {
    const person = await seat();
    const location = randomUUID();
    await run(
      `insert into location_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       values ($1, $2, $3, 'building', 'B1', 'Block 1', '/B1', 0, $4, $4)`,
      [location, TENANT, PROJECT, person.userId],
    );
    await run(
      `update project_member_roles set role_key = 'site_engineer',
         abac_conditions = jsonb_build_object('disciplines', 'all', 'locations', jsonb_build_array($2::text))
       where project_member_id = (select id from project_members where participant_id = $1)`,
      [person.participantId, location],
    );
    const paths = vi.spyOn(ParticipationRepository.prototype, 'findLocationPaths');
    const browser = await signedIn(person);
    await browser.request('GET', devicesOf(PROJECT));
    await run(`update location_nodes set code = 'B9', path = '/B9' where id = $1`, [location]);
    await browser.request('GET', devicesOf(PROJECT));

    const resolved = await Promise.all(
      paths.mock.results.map((result) => result.value as Promise<unknown>),
    );
    expect(resolved).toEqual([new Map([[location, '/B1']]), new Map([[location, '/B9']])]);
    paths.mockRestore();
  });

  it('takes the access away on the next request when a location moves or is archived', async () => {
    const person = await seat();
    const [building, floor] = [randomUUID(), randomUUID()];
    const node = (id: string, type: string, code: string, path: string, parent: string | null) =>
      run(
        `insert into location_nodes (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $9)`,
        [id, TENANT, PROJECT, parent, type, code, path, parent === null ? 0 : 1, person.userId],
      );
    await node(building, 'building', 'T1', '/T1', null);
    await node(floor, 'floor', 'F2', '/T1/F2', building);
    await run(
      `update project_member_roles set role_key = 'site_engineer',
         abac_conditions = jsonb_build_object('disciplines', 'all', 'locations', jsonb_build_array($2::text))
       where project_member_id = (select id from project_members where participant_id = $1)`,
      [person.participantId, building],
    );
    const principals = capturePrincipals();
    const browser = await signedIn(person);
    /** May the latest principal work on a record of that floor, wherever the floor is now? */
    const reachesFloor = async (): Promise<boolean> => {
      await browser.request('GET', devicesOf(PROJECT));
      const principal = principals.latest();
      const { rows } = await run(`select path from location_nodes where id = $1`, [floor]);
      const record = {
        tenantId: TENANT,
        projectId: PROJECT,
        ownerOrgId: principal.orgId,
        createdBy: principal.userId,
        locationPath: (rows[0] as { path: string }).path,
      };
      return ROLE_GRANTS.site_engineer.permissions.some(
        (permission) => decide({ principal, permission, resource: record }).effect === 'allow',
      );
    };

    expect(await reachesFloor()).toBe(true);
    await run(`update location_nodes set path = '/T9/F2' where id = $1`, [floor]);
    expect(await reachesFloor()).toBe(false);
    await run(`update location_nodes set path = '/T1/F2' where id = $1`, [floor]);
    expect(await reachesFloor()).toBe(true);
    await run(`update location_nodes set deleted_at = now() where id = $1`, [building]);
    expect(await reachesFloor()).toBe(false);
    principals.restore();
  });

  it('ends the session of a removed user', async () => {
    const person = await seat();
    const browser = await signedIn(person);
    await run(`update users set deleted_at = now() where id = $1`, [person.userId]);

    const first = await browser.request('GET', devicesOf(PROJECT));
    const second = await browser.request('GET', devicesOf(PROJECT));

    for (const response of [first, second]) {
      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({ code: 'SESSION_REVOKED' });
    }
  });

  it('refuses a bearer token even beside a valid cookie', async () => {
    const browser = await signedIn(await seat());

    const response = await browser.request('GET', devicesOf(PROJECT), {
      authorization: 'Bearer anything',
    });

    expect(response.statusCode).toBe(401);
  });

  it('refuses an unsafe request without the CSRF header', async () => {
    const browser = await signedIn(await seat());

    const response = await browser.request('POST', devicesOf(PROJECT));

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'CSRF_REJECTED' });
  });

  it('answers 401 to a visitor', async () => {
    expect((await new Browser(app).request('GET', devicesOf(PROJECT))).statusCode).toBe(401);
  });
});

/** Each case leaves one row behind that only one filter of the seat read keeps out. */
describe('rows the seat read leaves out', () => {
  it.each([
    ['a deleted participation', `update participants set deleted_at = now() where id = $1`],
    [
      'a deleted membership',
      `update memberships set deleted_at = now()
       where organisation_id = (select organisation_id from participants where id = $1)`,
    ],
  ])('answers 404 after %s', async (_label, statement) => {
    const person = await seat();
    const browser = await signedIn(person);
    expect((await browser.request('GET', devicesOf(PROJECT))).statusCode).toBe(200);

    await run(statement, [person.participantId]);

    expect((await browser.request('GET', devicesOf(PROJECT))).statusCode).toBe(404);
  });

  it('gives nothing for a role that names a location of another project', async () => {
    const person = await seat();
    const browser = await signedIn(person);
    const location = randomUUID();
    await run(
      `insert into location_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       values ($1, $2, $3, 'building', 'X1', 'Elsewhere', '/X1', 0, $4, $4)`,
      [location, TENANT, OTHER_PROJECT, person.userId],
    );
    await run(
      `update project_member_roles set abac_conditions = $1
       where project_member_id = (select id from project_members where participant_id = $2)`,
      [JSON.stringify({ locations: [location] }), person.participantId],
    );
    const captured = capturePrincipals();

    await browser.request('GET', devicesOf(PROJECT));

    expect(captured.latest().assignments).toEqual([]);
    captured.restore();
  });
});

/**
 * Party-type limits are closed by default (#237, #247), so each kind of party that signs in is
 * shown to keep an ordinary right, from its rows through the factory to the policy.
 */
describe('the principal built for each party type', () => {
  it.each([
    ['developer', 'project_director'],
    ['pmc', 'project_director'],
    ['cost_consultant', 'developer_representative'],
    ['lead_consultant', 'resident_engineer'],
    ['mep_consultant', 'resident_engineer'],
    ['design_subconsultant', 'consultant_document_controller'],
    ['supervision_consultant', 'resident_engineer'],
    ['main_contractor', 'project_manager'],
    ['enabling_contractor', 'project_manager'],
  ])('lets a %s read what its role reads', async (partyType, roleKey) => {
    const person = await seat();
    const { rows } = await run(`select organisation_id from participants where id = $1`, [
      person.participantId,
    ]);
    const { organisation_id: organisationId } = rows[0] as { organisation_id: string };
    await run(`update organisations set party_types = array[$1] where id = $2`, [
      partyType,
      organisationId,
    ]);
    await run(`update participants set party_type = $1 where id = $2`, [
      partyType,
      person.participantId,
    ]);
    await run(
      `update project_member_roles set role_key = $1, abac_conditions = $2
       where project_member_id = (select id from project_members where participant_id = $3)`,
      [roleKey, JSON.stringify({ disciplines: 'all', locations: 'all' }), person.participantId],
    );
    const browser = await signedIn(person);
    const captured = capturePrincipals();

    await browser.request('GET', devicesOf(PROJECT));
    const principal = captured.latest();
    captured.restore();

    const resource = { tenantId: TENANT, projectId: PROJECT, ownerOrgId: organisationId };
    expect(principal.partyTypeId).toBe(partyType);
    for (const permission of ['document:view', 'rfi:view'] as const) {
      expect(decide({ principal, permission, resource }), permission).toMatchObject({
        effect: 'allow',
      });
    }
  });
});
