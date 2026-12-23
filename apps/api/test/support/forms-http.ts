import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { companyRolesFor, type Principal, type RoleAssignment } from '@pm/policy';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { Database } from '../../src/platform/database/database.js';
import { testConfig } from './attachments-fixtures.js';
import { startMigratedPostgres, type MigratedPostgres } from './migrated-postgres.js';

// The forms routes through the real guard, pipes and database, shared by the HTTP test files.

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
export const ORG = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
export const HOST_ORG = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
export const RIVAL_ORG = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
export const CONSULTANT_ORG = 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3';
const AUTHOR = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
const PUBLISHER = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
const OUTSIDER = 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0';
export const DEFINITIONS = '/api/v1/form-definitions';
export const VERSIONS = '/api/v1/form-versions';

const principalOf = (
  userId: string,
  tenantId: string,
  roleId: RoleAssignment['roleId'] = 'project_manager',
  scope: RoleAssignment['scope'] = { level: 'tenant' },
  organisation: Partial<Principal> = {},
): Principal => ({
  userId,
  tenantId,
  orgId: ORG,
  partyType: 'contractor',
  partyTypeId: 'main_contractor',
  assignments: [{ roleId, scope }],
  ...organisation,
});

export const withoutPermission = principalOf(AUTHOR, TENANT_A, 'contractor_document_controller');
export const projectOnly = principalOf(AUTHOR, TENANT_A, 'project_manager', {
  level: 'project',
  projectId: PROJECT,
});
const HOST: Partial<Principal> = {
  orgId: HOST_ORG,
  partyType: 'developer',
  partyTypeId: 'developer',
  hostTenant: true,
};
const tenantWide: RoleAssignment['scope'] = { level: 'tenant' };
/** The host's administrator: the usual caller, whose templates serve every project. */
export const author = principalOf(AUTHOR, TENANT_A, 'tenant_admin', tenantWide, HOST);
export const publisher = principalOf(PUBLISHER, TENANT_A, 'tenant_admin', tenantWide, HOST);
/** A guest's person on a project who is also their company's administrator. */
const alsoAdmin = (seat: Principal): Principal => ({
  ...seat,
  assignments: [...seat.assignments, { roleId: 'organisation_admin', scope: { level: 'tenant' } }],
});
/** An administrator of a company of another tenant. */
export const otherCompany = alsoAdmin(principalOf(OUTSIDER, TENANT_B));
/** A main contractor, a guest of the host. */
export const contractor = alsoAdmin(principalOf(AUTHOR, TENANT_A));
/** A second main contractor, with the same tenant-wide role as `contractor`. */
export const rival = alsoAdmin(
  principalOf(PUBLISHER, TENANT_A, 'project_manager', tenantWide, {
    orgId: RIVAL_ORG,
  }),
);
export const consultant = alsoAdmin(
  principalOf(PUBLISHER, TENANT_A, 'consultant_document_controller', tenantWide, {
    orgId: CONSULTANT_ORG,
    partyType: 'consultant',
    partyTypeId: 'lead_consultant',
  }),
);
/** A guest holding the host's own administrator role: the role's party does not fit it. */
export const guestAsAdmin = principalOf(PUBLISHER, TENANT_A, 'tenant_admin', tenantWide, {
  orgId: RIVAL_ORG,
});
let principal: Principal;

export const text = (value: string) => ({ en: value, ar: 'نص' });
export const definition = (key: string, over: Record<string, unknown> = {}) => ({
  schema: 1,
  key,
  title: text('Rebar checklist'),
  kind: 'checklist',
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'main',
      title: text('Main'),
      fields: [{ key: 'cover_ok', type: 'check', label: text('Cover is correct') }],
    },
  ],
  ...over,
});

/** The seat the session layer gives a company route: the company roles of the caller only. */
const companyOf = (caller: Principal) => ({
  userId: caller.userId,
  tenantId: caller.tenantId,
  orgId: caller.orgId,
  hostTenant: caller.hostTenant === true,
  partyTypes: [{ id: caller.partyTypeId, class: caller.partyType }],
  roles: companyRolesFor(
    caller.hostTenant === true,
    caller.assignments.map((assignment) => assignment.roleId),
  ),
});

let postgres: MigratedPostgres;
let app: NestFastifyApplication;
let keys = 0;

export async function startFormsApi(): Promise<void> {
  principal = author;
  postgres = await startMigratedPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'A'), ($2, 'B')`, [
    TENANT_A,
    TENANT_B,
  ]);
  await postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values
       ($1, $4, 'Author'), ($2, $4, 'Publisher'), ($3, $5, 'Outsider')`,
    [AUTHOR, PUBLISHER, OUTSIDER, TENANT_A, TENANT_B],
  );
  await postgres.adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values
       ($1, $5, 'Contractor', '{main_contractor}'), ($2, $5, 'Host', '{developer}'),
       ($3, $5, 'Rival', '{main_contractor}'), ($4, $5, 'Consultant', '{lead_consultant}')`,
    [ORG, HOST_ORG, RIVAL_ORG, CONSULTANT_ORG, TENANT_A],
  );
  const config = testConfig();
  const database = postgres.createAppDatabase(4);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({
      withScope: database.withScope.bind(database),
      withTenant: database.withTenant.bind(database),
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      // Read at request start, so two requests in flight keep their own caller.
      const caller = request.headers['x-test-user'] ? publisher : principal;
      Object.assign(request, { principal: caller, company: companyOf(caller) });
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

export async function stopFormsApi(): Promise<void> {
  await app.close();
  await postgres.stop();
}

/** A provider of the running application, for work that has no route. */
export const provider = <T>(token: new (...args: never[]) => T): T => app.get(token);

/** Who the next injected request without `x-test-user` is from, as `send` sets it. */
export const actAs = (caller: Principal): void => {
  principal = caller;
};
export const inject = (options: InjectOptions): Promise<LightMyRequestResponse> =>
  app.inject(options);

export const nextKey = () => `00000000-0000-4000-8000-${String(++keys).padStart(12, '0')}`;
export const send = (
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  options: { payload?: unknown; ifMatch?: string; key?: string | null; as?: Principal } = {},
): Promise<LightMyRequestResponse> => {
  principal = options.as ?? author;
  const headers: Record<string, string> = {};
  if (options.ifMatch !== undefined) headers['if-match'] = options.ifMatch;
  if (method === 'POST' && options.key !== null)
    headers['idempotency-key'] = `"${options.key ?? nextKey()}"`;
  return app.inject({
    method,
    url,
    headers,
    ...(options.payload === undefined ? {} : { payload: options.payload as object }),
  });
};
/* eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- names the expected shape */
export const body = <T = Record<string, unknown>>(response: { body: string }) =>
  JSON.parse(response.body) as T;
export const codeOf = (response: { body: string }) => body<{ code: string }>(response).code;

export async function create(key: string, over: Record<string, unknown> = {}) {
  const response = await send('POST', DEFINITIONS, {
    payload: { document: definition(key, over) },
  });
  expect(response.statusCode).toBe(201);
  return body<{ id: string }>(response).id;
}
export const publish = (
  id: string,
  ifMatch: string,
  as: Principal = publisher,
  key?: string,
): Promise<LightMyRequestResponse> =>
  send('POST', `${DEFINITIONS}/${id}/versions`, {
    as,
    ifMatch,
    ...(key === undefined ? {} : { key }),
  });
export const count = async (sql: string, values: unknown[] = []) =>
  (await postgres.adminPool.query<{ n: number }>(`select count(*)::int as n from ${sql}`, values))
    .rows[0]?.n;

export const insertRows = async (sql: string, values: unknown[]): Promise<void> => {
  await postgres.adminPool.query(sql, values);
};
/** An active participation of an organisation in a project. */
export const participate = (projectId: string, orgId: string, partyType: string): Promise<void> =>
  insertRows(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, $4, 'active')`,
    [TENANT_A, projectId, orgId, partyType],
  );
export const insertProject = (id: string, code: string): Promise<void> =>
  insertRows(`insert into projects (id, tenant_id, name, code) values ($1, $2, $3, $3)`, [
    id,
    TENANT_A,
    code,
  ]);
