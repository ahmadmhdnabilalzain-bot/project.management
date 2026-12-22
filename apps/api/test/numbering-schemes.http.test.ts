import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal, RoleAssignment } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import type { PrincipalRequest } from '../src/platform/authz/index.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// The number-pattern routes through the real guard, pipes and database.

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const CONTRACTOR = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
const CONSULTANT = 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0';
const USER = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
const BASE = `/api/v1/projects/${PROJECT}/numbering-schemes`;

const PARTY_TYPES: Readonly<Partial<Record<Principal['partyType'], string>>> = {
  contractor: 'main_contractor',
  consultant: 'lead_consultant',
  subcontractor: 'nominated_subcontractor',
};

const principalOf = (
  roleId: RoleAssignment['roleId'],
  partyType: Principal['partyType'],
  orgId: string,
): Principal => ({
  userId: USER,
  tenantId: TENANT,
  orgId,
  partyType,
  ...(PARTY_TYPES[partyType] === undefined ? {} : { partyTypeId: PARTY_TYPES[partyType] }),
  assignments: [{ roleId, scope: { level: 'project', projectId: PROJECT } }],
});

const controller = principalOf('contractor_document_controller', 'contractor', CONTRACTOR);
let principal = controller;

let postgres: MigratedPostgres;
let app: NestFastifyApplication;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  const { adminPool } = postgres;
  await adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant')`, [TENANT]);
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'AZR')`,
    [PROJECT, TENANT],
  );
  await adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values
       ($1, $3, 'Main contractor', '{main_contractor}'), ($2, $3, 'Consultant', '{lead_consultant}')`,
    [CONTRACTOR, CONSULTANT, TENANT],
  );
  await adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status) values
       ($1, $2, $3, 'main_contractor', 'user', 'active'), ($1, $2, $4, 'lead_consultant', 'user', 'active')`,
    [TENANT, PROJECT, CONTRACTOR, CONSULTANT],
  );
  const config = testConfig();
  const database = postgres.createAppDatabase(2);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({
      // The harness owns the pool and ends it, so the app gets no shutdown hook of its own.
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
      (request as PrincipalRequest).principal = principal;
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await postgres.stop();
});

const get = (path: string) => app.inject({ method: 'GET', url: `${BASE}${path}` });
const put = (series: string, pattern: string, ifMatch?: string) =>
  app.inject({
    method: 'PUT',
    url: `${BASE}/${series}`,
    payload: { pattern, reason: 'project numbering procedure' },
    headers: ifMatch === undefined ? {} : { 'if-match': ifMatch },
  });
const codeOf = (response: { body: string }) => (JSON.parse(response.body) as { code: string }).code;

describe('number pattern HTTP API', () => {
  it('reads the default, stores a pattern with If-Match and previews it', async () => {
    const before = await get('/RFI');
    const stored = await put('RFI', 'Q/{PROJ}/{SEQ:3}', '"0"');
    const preview = await get('/RFI/preview');
    const list = await get('');

    expect(before.json()).toMatchObject({ isDefault: true, rowVersion: 0 });
    expect(before.headers.etag).toBe('"0"');
    expect(stored.statusCode).toBe(200);
    expect(stored.headers.etag).toBe('"1"');
    expect(preview.json()).toEqual({ nextNumber: 'Q/AZR/001' });
    expect(list.json()).toMatchObject({ items: [{ series: 'RFI', rowVersion: 1 }] });
  });

  it.each([
    ['no If-Match', 'EI-{SEQ:4}', undefined, 428, 'PRECONDITION_REQUIRED'],
    ['a malformed If-Match', 'EI-{SEQ:4}', '*', 400, 'VALIDATION_FAILED'],
    ['a stale If-Match', 'EI-{SEQ:4}', '"3"', 409, 'STALE_VERSION'],
    ['a pattern outside the grammar', 'EI-{REV}', '"0"', 422, 'NUMBERING_PATTERN_INVALID'],
  ])('refuses %s', async (_label, pattern, ifMatch, status, code) => {
    const response = await put('EI', pattern, ifMatch);

    expect(response.statusCode).toBe(status);
    expect(codeOf(response)).toBe(code);
  });

  it.each([
    ['the reason', 'M-{SEQ:4}', 'agreed for AED 5,000,000'],
    ['the pattern', 'AED-5000000-{SEQ:4}', 'project numbering procedure'],
  ])('refuses money written in %s', async (_field, pattern, reason) => {
    const response = await app.inject({
      method: 'PUT',
      url: `${BASE}/MEMO`,
      payload: { pattern, reason },
      headers: { 'if-match': '"0"' },
    });

    expect(response.statusCode).toBe(422);
    expect(codeOf(response)).toBe('MONEY_IN_TEXT');
  });

  it('tells a stale editor the current version', async () => {
    await put('PIN', 'P-{SEQ:4}', '"0"');
    const stale = await put('PIN', 'N-{SEQ:4}', '"0"');

    expect(stale.json()).toMatchObject({
      code: 'STALE_VERSION',
      params: { currentRowVersion: 1 },
    });
  });

  it.each([
    ['a NUL', 0x00],
    ['a bell', 0x07],
    ['a delete', 0x7f],
  ])('refuses %s in the reason as invalid input, not a server error', async (_label, code) => {
    const response = await app.inject({
      method: 'PUT',
      url: `${BASE}/AI`,
      payload: { pattern: 'AI-{SEQ:4}', reason: `before${String.fromCharCode(code)}after` },
      headers: { 'if-match': '"0"' },
    });

    expect(response.statusCode).toBe(400);
    expect(codeOf(response)).toBe('VALIDATION_FAILED');
  });

  it('refuses a series code that is not one', async () => {
    expect((await get('/rfi')).statusCode).toBe(400);
  });

  it.each([
    [
      'another party’s document controller',
      'consultant_document_controller',
      'consultant',
      CONSULTANT,
    ],
    ['a role without the permission', 'subcontractor_pm', 'subcontractor', CONTRACTOR],
  ] as const)('forbids %s to change or preview', async (_label, roleId, partyType, orgId) => {
    principal = principalOf(roleId, partyType, orgId);
    try {
      expect((await put('LTR', 'L-{SEQ:4}', '"0"')).statusCode).toBe(403);
      expect((await get('/LTR/preview')).statusCode).toBe(403);
    } finally {
      principal = controller;
    }
  });
});
