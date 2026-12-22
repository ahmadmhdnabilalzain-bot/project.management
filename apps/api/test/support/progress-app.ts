import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { expect, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { PROGRESS_GATE, type ProgressGate } from '../../src/modules/progress/progress-gate.js';
import type { PrincipalRequest } from '../../src/platform/authz/index.js';
import { Database } from '../../src/platform/database/database.js';
import { testConfig } from './attachments-fixtures.js';
import { PEOPLE, type Person, PROJECT, seedProgressScenario } from './progress-scenario.js';
import { startWorkflowPostgres } from './workflow-postgres.js';

export const BASE = `/api/v1/projects/${PROJECT}/progress/entries`;

/**
 * The application with the real routes, the real `PolicyGuard` and role grants, and the real
 * database with the migration's policies and triggers. Only sign-in and the hold-point gate are
 * doubles.
 */
export async function startProgressApp(seed = seedProgressScenario) {
  const postgres = await startWorkflowPostgres();
  const database = postgres.createAppDatabase(6);
  const gate = { check: vi.fn<ProgressGate['check']>(() => Promise.resolve()) };
  await seed(postgres.adminPool);
  const config = testConfig();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue(database)
    .overrideProvider(PROGRESS_GATE)
    .useValue(gate)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  // Stands in for the auth-session module (ADR-0011), which will set the principal.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const target: PrincipalRequest = request;
      const person = request.headers['x-test-person'] as Person | undefined;
      if (person !== undefined) target.principal = PEOPLE[person];
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  async function stop(): Promise<void> {
    // The app and the harness share one pool: only the harness may end it.
    vi.spyOn(database, 'onApplicationShutdown').mockResolvedValueOnce(undefined);
    await app.close();
    await postgres.stop();
  }

  function post(person: Person, url: string, payload: object, key: string = randomUUID()) {
    return app.inject({
      method: 'POST',
      url,
      headers: { 'x-test-person': person, 'idempotency-key': `"${key}"` },
      payload,
    });
  }

  const claim = (person: Person, payload: object, key?: string) => post(person, BASE, payload, key);

  async function scalar<T>(text: string, values: unknown[] = []): Promise<T> {
    const result = await postgres.adminPool.query<{ value: T }>(text, values);
    return result.rows[0]?.value as T;
  }

  /** The leaf's version now, as the list a consultant works from would give it. */
  const versionOf = (entryId: string) =>
    scalar<number>(
      `select c.row_version as value from progress_leaf_current c
       join progress_entry e on e.wbs_node_id = c.wbs_node_id where e.id = $1`,
      [entryId],
    );

  /** `ifMatch`: omitted reads the current version, `null` sends no header. */
  async function decide(person: Person, entryId: string, payload: object, ifMatch?: number | null) {
    const version = ifMatch === undefined ? await versionOf(entryId) : ifMatch;
    return app.inject({
      method: 'POST',
      url: `${BASE}/${entryId}/verifications`,
      headers: {
        'x-test-person': person,
        'idempotency-key': `"${randomUUID()}"`,
        ...(version === null ? {} : { 'if-match': `"${String(version)}"` }),
      },
      payload,
    });
  }

  async function entered(person: Person, payload: object): Promise<string> {
    const response = await claim(person, payload);
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ id: string }>().id;
  }

  const current = (nodeId: string) =>
    postgres.adminPool
      .query<{ claimed_ppm: number; certified_ppm: number | null }>(
        'select claimed_ppm, certified_ppm from progress_leaf_current where wbs_node_id = $1',
        [nodeId],
      )
      .then((result) => result.rows[0]);

  const count = (table: string) => scalar<number>(`select count(*)::int as value from ${table}`);

  function get(person: Person, path: string) {
    return app.inject({
      method: 'GET',
      url: `/api/v1/projects/${PROJECT}/progress/${path}`,
      headers: { 'x-test-person': person },
    });
  }

  return {
    postgres,
    database,
    get,
    app,
    gate,
    stop,
    post,
    claim,
    decide,
    versionOf,
    entered,
    scalar,
    current,
    count,
  };
}
