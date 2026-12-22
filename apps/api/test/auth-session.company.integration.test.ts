import { randomUUID } from 'node:crypto';
import { Controller, Get, Module, Post } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CompanyRoute,
  type PrincipalRequest,
  RequirePermission,
} from '../src/platform/authz/index.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** A signed-in browser on a route that names no project (RULINGS 15). */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();

const ownCompany = (request: PrincipalRequest) => ({
  tenantId: request.principal?.tenantId ?? '',
  ownerOrgId: request.principal?.orgId ?? '',
});

@Controller('v1')
class CompanyProbeController {
  @CompanyRoute()
  @RequirePermission('organisation:view', ownCompany)
  @Get('organisations/:organisationId/probe')
  view() {
    return {};
  }

  @CompanyRoute()
  @RequirePermission('organisation:edit', ownCompany)
  @Post('organisations/:organisationId/probe')
  edit() {
    return {};
  }

  // Not declared a company route: a route without a project stays closed.
  @RequirePermission('organisation:view', ownCompany)
  @Get('undeclared-probe')
  undeclared() {
    return {};
  }
}

@Module({ controllers: [CompanyProbeController] })
class CompanyProbeModule {}

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
const probe = (organisationId: string) => `/api/v1/organisations/${organisationId}/probe`;

async function signedIn(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

async function holding(roleKey: string | null): Promise<Person> {
  const person = await people.seat(PROJECT);
  if (roleKey !== null) {
    await run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, $1 from memberships where user_id = $2`,
      [roleKey, person.userId],
    );
  }
  return person;
}

const sessionOf = async (browser: Browser) =>
  (await browser.request('GET', '/api/auth/session')).json<{
    user: { companyPermissions: string[] };
  }>().user;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, database, [CompanyProbeModule]);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a session on a company route', () => {
  it('has the rights of the company role, on the own company alone', async () => {
    const person = await holding('organisation_admin');
    const browser = await signedIn(person);

    expect((await browser.request('GET', probe(person.organisationId))).statusCode).toBe(200);
    expect((await browser.csrf('POST', probe(person.organisationId))).statusCode).toBe(201);
    expect((await browser.request('GET', probe(randomUUID()))).statusCode).toBe(404);
  });

  // The project seat of this person is a project manager: it gives nothing outside the project.
  it('gets nothing from a project seat', async () => {
    const person = await holding(null);
    const browser = await signedIn(person);

    expect((await browser.csrf('POST', probe(person.organisationId))).statusCode).toBe(404);
    expect((await sessionOf(browser)).companyPermissions).toEqual([]);
  });

  it('keeps a route that is not declared closed, whatever the role', async () => {
    const browser = await signedIn(await holding('organisation_admin'));

    expect((await browser.request('GET', '/api/v1/undeclared-probe')).statusCode).toBe(403);
  });

  it('tells the screens what the chosen company permits', async () => {
    const browser = await signedIn(await holding('organisation_admin'));

    expect((await sessionOf(browser)).companyPermissions).toContain('organisation:edit');
  });

  it('asks a person of two companies to choose, with a code of its own', async () => {
    const person = await holding('organisation_admin');
    const second = await people.organisation('Second');
    await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
      TENANT,
      person.userId,
      second,
    ]);
    const browser = await signedIn(person);

    const response = await browser.request('GET', probe(person.organisationId));

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'COMPANY_NOT_CHOSEN' });
    expect((await sessionOf(browser)).companyPermissions).toEqual([]);
  });

  it('refuses a change by a company suspended everywhere', async () => {
    const person = await holding('organisation_admin');
    const browser = await signedIn(person);
    await run(`update participants set status = 'suspended' where id = $1`, [person.participantId]);

    expect((await browser.csrf('POST', probe(person.organisationId))).statusCode).toBe(403);
    expect((await browser.request('GET', probe(person.organisationId))).statusCode).toBe(200);
  });
});
