import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal, RoleAssignment } from '@pm/policy';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import type { PrincipalRequest } from '../../src/platform/authz/index.js';
import { Database } from '../../src/platform/database/database.js';
import { testConfig } from './attachments-fixtures.js';
import { startMigratedPostgres, type MigratedPostgres } from './migrated-postgres.js';

// The forms routes through the real guard, pipes and database, shared by the HTTP test files.

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const ORG = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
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
): Principal => ({
  userId,
  tenantId,
  orgId: ORG,
  partyType: 'contractor',
  partyTypeId: 'main_contractor',
  assignments: [{ roleId, scope }],
});

export const author = principalOf(AUTHOR, TENANT_A);
export const publisher = principalOf(PUBLISHER, TENANT_A);
export const otherCompany = principalOf(OUTSIDER, TENANT_B);
export const withoutPermission = principalOf(AUTHOR, TENANT_A, 'contractor_document_controller');
export const projectOnly = principalOf(AUTHOR, TENANT_A, 'project_manager', {
  level: 'project',
  projectId: PROJECT,
});
let principal = author;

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

let postgres: MigratedPostgres;
let app: NestFastifyApplication;
let keys = 0;

export async function startFormsApi(): Promise<void> {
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
      (request as PrincipalRequest).principal = request.headers['x-test-user']
        ? publisher
        : principal;
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

export async function stopFormsApi(): Promise<void> {
  await app.close();
  await postgres.stop();
}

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
export const insertProject = (id: string, code: string): Promise<void> =>
  insertRows(`insert into projects (id, tenant_id, name, code) values ($1, $2, $3, $3)`, [
    id,
    TENANT_A,
    code,
  ]);
