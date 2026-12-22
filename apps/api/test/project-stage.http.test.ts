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

// The project-stage routes through the real guard, pipes and database.

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const OTHER_PROJECT = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const MISSING_PROJECT = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const OWNER = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
const USER = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
const EVIDENCE = { kind: 'contract', id: 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0' };
const BASE = `/api/v1/projects/${PROJECT}/stage`;

const principalOf = (roleId: RoleAssignment['roleId']): Principal => ({
  userId: USER,
  tenantId: TENANT,
  orgId: OWNER,
  partyType: 'developer',
  partyTypeId: 'developer',
  assignments: [PROJECT, OTHER_PROJECT].map((projectId) => ({
    roleId,
    scope: { level: 'project', projectId },
  })),
});

const employer = principalOf('tender_employer_representative');
/** The same role over the whole tenant, so a project that does not exist passes the guard. */
const tenantWideEmployer: Principal = {
  ...employer,
  assignments: [{ roleId: 'tender_employer_representative', scope: { level: 'tenant' } }],
};
let principal = employer;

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
       ($1, $2, 'Owner', '{developer}')`,
    [OWNER, TENANT],
  );
  await adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, 'developer', 'user', 'active')`,
    [TENANT, PROJECT, OWNER],
  );
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values ($1, $2, 'Annex', 'ANX')`,
    [OTHER_PROJECT, TENANT],
  );
  await adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, 'developer', 'user', 'active')`,
    [TENANT, OTHER_PROJECT, OWNER],
  );
  await adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Owner representative')`,
    [USER, TENANT],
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

const get = () => app.inject({ method: 'GET', url: BASE });
const post = (path: string, payload: object, key?: string, project = PROJECT) =>
  app.inject({
    method: 'POST',
    url: `${BASE.replace(PROJECT, project)}${path}`,
    payload,
    headers: key === undefined ? {} : { 'idempotency-key': `"${key}"` },
  });
const codeOf = (response: { body: string }) => (JSON.parse(response.body) as { code: string }).code;
const opening = { stage: 'tender', reason: 'joined while the tender was open', evidence: EVIDENCE };

describe('project stage HTTP API', () => {
  it('refuses both writes to a role that may only view, and a request without a key', async () => {
    principal = principalOf('project_director');
    const read = await get();
    const refused = await post('/open', opening, 'key-refused-1');
    const refusedMark = await post('/early-works', { evidence: EVIDENCE }, 'key-refused-2');
    principal = employer;
    const keyless = await post('/open', opening);

    expect(read.statusCode).toBe(200);
    expect(refused.statusCode).toBe(403);
    expect(refusedMark.statusCode).toBe(403);
    expect(codeOf(keyless)).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await get()).json()).toEqual({ stage: 'appointment', earlyWorks: false });
  });

  it('refuses a body that names no stage to open at, no reason or a malformed evidence', async () => {
    const bodies = [
      { ...opening, stage: 'appointment' },
      { ...opening, reason: '  ' },
      { ...opening, evidence: { kind: 'Not A Kind', id: EVIDENCE.id } },
      { ...opening, evidence: { kind: 'contract', id: 'x' } },
    ];
    for (const [index, body] of bodies.entries()) {
      expect((await post('/open', body, `key-invalid-${String(index)}`)).statusCode).toBe(400);
    }
  });

  it('opens a joining project once, and replays a retry', async () => {
    const first = await post('/open', opening, 'key-open-0001');
    const retry = await post('/open', opening, 'key-open-0001');
    const again = await post('/open', { ...opening, stage: 'award' }, 'key-open-0002');

    expect(first.json()).toEqual({ stage: 'tender', earlyWorks: false });
    expect(retry.statusCode).toBe(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.json()).toEqual(first.json());
    expect(codeOf(again)).toBe('STAGE_TRANSITION_BLOCKED');
  });

  it('marks early works and keeps one mark', async () => {
    const first = await post('/early-works', { evidence: EVIDENCE }, 'key-early-0001');
    const second = await post('/early-works', { evidence: EVIDENCE }, 'key-early-0002');

    expect(first.json()).toEqual({ stage: 'tender', earlyWorks: true });
    expect(second.json()).toEqual(first.json());
    const audited = await postgres.adminPool.query(
      `select count(*)::int as n from audit_event where action = 'project.early_works_marked'`,
    );
    expect(audited.rows).toEqual([{ n: 1 }]);
  });

  it('never replays a key for another project, body or command', async () => {
    const reused = [
      await post('/open', opening, 'key-open-0001', OTHER_PROJECT),
      await post('/open', { ...opening, stage: 'award' }, 'key-open-0001'),
      await post('/early-works', { evidence: EVIDENCE }, 'key-open-0001'),
    ];

    for (const response of reused) {
      expect(codeOf(response)).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(response.headers['idempotent-replayed']).toBeUndefined();
    }
  });

  it('answers 404 on every route for a project that does not exist', async () => {
    principal = tenantWideEmployer;
    const url = BASE.replace(PROJECT, MISSING_PROJECT);
    const responses = [
      await app.inject({ method: 'GET', url }),
      await post('/open', opening, 'key-missing-1', MISSING_PROJECT),
      await post('/early-works', { evidence: EVIDENCE }, 'key-missing-2', MISSING_PROJECT),
    ];
    principal = employer;

    expect(responses.map((response) => response.statusCode)).toEqual([404, 404, 404]);
  });
});
