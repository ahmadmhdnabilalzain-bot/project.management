import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { PROGRESS_GATE, type ProgressGate } from '../src/modules/progress/progress-gate.js';
import { ProgressCommandError } from '../src/modules/progress/progress.errors.js';
import type { PrincipalRequest } from '../src/platform/authz/index.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import {
  BARE_NODE,
  LEAVES,
  LOCATION,
  ORG,
  OTHER_PROJECT,
  PEOPLE,
  type Person,
  PROJECT,
  ROOT_NODE,
  seedProgressScenario,
  TENANT,
} from './support/progress-scenario.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * The progress commands through the real routes, the real `PolicyGuard` and role grants, the real
 * database with the migration's policies and triggers. Only sign-in and the hold-point gate are
 * doubles.
 */
const BASE = `/api/v1/projects/${PROJECT}/progress/entries`;

let postgres: WorkflowPostgres;
let database: Database;
let app: NestFastifyApplication;
const gate = { check: vi.fn<ProgressGate['check']>(() => Promise.resolve()) };

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  database = postgres.createAppDatabase(6);
  await seedProgressScenario(postgres.adminPool);
  const config = testConfig();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue(database)
    .overrideProvider(PROGRESS_GATE)
    .useValue(gate)
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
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
}, 120_000);

afterAll(async () => {
  // The app and the harness share one pool: only the harness may end it.
  vi.spyOn(database, 'onApplicationShutdown').mockResolvedValueOnce(undefined);
  await app.close();
  await postgres.stop();
});

function post(person: Person, url: string, payload: object, key: string = randomUUID()) {
  return app.inject({
    method: 'POST',
    url,
    headers: { 'x-test-person': person, 'idempotency-key': `"${key}"` },
    payload,
  });
}

const claim = (person: Person, payload: object, key?: string) => post(person, BASE, payload, key);

const decide = (person: Person, entryId: string, payload: object) =>
  post(person, `${BASE}/${entryId}/verifications`, payload);

const concrete = (quantityMilli: number, asOfDate: string, extra: object = {}) => ({
  wbsNodeId: LEAVES.concrete.id,
  asOfDate,
  quantityMilli,
  ...extra,
});

async function entered(person: Person, payload: object): Promise<string> {
  const response = await claim(person, payload);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
}

async function scalar<T>(text: string, values: unknown[] = []): Promise<T> {
  const result = await postgres.adminPool.query<{ value: T }>(text, values);
  return result.rows[0]?.value as T;
}

const current = (nodeId: string) =>
  postgres.adminPool
    .query<{ claimed_ppm: number; certified_ppm: number | null }>(
      'select claimed_ppm, certified_ppm from progress_leaf_current where wbs_node_id = $1',
      [nodeId],
    )
    .then((result) => result.rows[0]);

const count = (table: string) => scalar<number>(`select count(*)::int as value from ${table}`);

const participantStatus = (organisationId: string, status: string) =>
  postgres.adminPool.query(
    'update participants set status = $2 where organisation_id = $1 and project_id = $3',
    [organisationId, status, PROJECT],
  );

describe('recording and verifying a claim', () => {
  it('stores the claim, then certifies it, with audit and outbox rows', async () => {
    const response = await claim('engineer', concrete(50_000, '2026-01-10'));

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({ claimedBp: 5000, isCorrection: false, warnings: [] });
    expect(await current(LEAVES.concrete.id)).toEqual({
      claimed_ppm: 500_000,
      certified_ppm: null,
    });
    expect(
      await scalar<string>(
        `select actual_start::text as value from wbs_progress_config where wbs_node_id = $1`,
        [LEAVES.concrete.id],
      ),
    ).toBe('2026-01-10');

    const { id } = response.json<{ id: string }>();
    const decision = await decide('resident', id, { status: 'accepted' });

    expect(decision.statusCode, decision.body).toBe(201);
    expect(decision.json()).toMatchObject({ verifiedBp: 5000, certifiedBp: 5000 });
    expect((await current(LEAVES.concrete.id))?.certified_ppm).toBe(500_000);
    const events = await postgres.adminPool.query<{ event_type: string }>(
      `select event_type from outbox_event where aggregate_id = $1 order by aggregate_version`,
      [LEAVES.concrete.id],
    );
    expect(events.rows.map((row) => row.event_type)).toEqual([
      'progress.entry_recorded.v1',
      'progress.node_certified.v1',
    ]);
    expect(
      await scalar<number>(
        `select count(*)::int as value from audit_event where action like 'progress.%'`,
      ),
    ).toBe(2);
  });

  it('replays a repeated command without a second row', async () => {
    const key = randomUUID();
    const first = await claim('engineer', concrete(52_000, '2026-01-11'), key);
    const before = await count('progress_entry');

    const again = await claim('engineer', concrete(52_000, '2026-01-11'), key);

    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(await count('progress_entry')).toBe(before);
  });

  it('claim_below_certified_is_rejected unless a reason is given', async () => {
    const refused = await claim('engineer', concrete(40_000, '2026-01-12'));
    expect(refused.json()).toMatchObject({ status: 422, code: 'PROGRESS_CLAIM_BELOW_CERTIFIED' });

    const corrected = await claim(
      'engineer',
      concrete(40_000, '2026-01-12', { correctionReason: 'Re-measured on site' }),
    );
    expect(corrected.json()).toMatchObject({ claimedBp: 4000, isCorrection: true });
    expect((await current(LEAVES.concrete.id))?.certified_ppm).toBe(500_000);
  });

  it('a decision on an older entry never replaces the certified value of a newer one', async () => {
    const older = await entered('engineer', concrete(60_000, '2026-02-01'));
    const newer = await entered('engineer', concrete(70_000, '2026-02-02'));
    await decide('resident', newer, { status: 'accepted' });

    const late = await decide('resident', older, { status: 'accepted' });

    expect(late.json()).toMatchObject({ verifiedBp: 6000, certifiedBp: 7000 });
  });

  it('a rejection needs a comment and leaves the certified value', async () => {
    const id = await entered('engineer', concrete(80_000, '2026-02-03'));

    const silent = await decide('resident', id, { status: 'rejected' });
    expect(silent.json()).toMatchObject({ code: 'PROGRESS_VERIFICATION_COMMENT_REQUIRED' });

    const rejected = await decide('resident', id, { status: 'rejected', comment: 'Not placed' });
    expect(rejected.json()).toMatchObject({ verifiedBp: null, certifiedBp: 7000 });
  });

  it('an adjustment certifies the consultant value', async () => {
    const id = await entered('engineer', concrete(90_000, '2026-02-04'));

    const adjusted = await decide('resident', id, {
      status: 'adjusted',
      quantityMilli: 75_000,
      comment: 'Level 3 not poured',
    });

    expect(adjusted.json()).toMatchObject({ verifiedBp: 7500, certifiedBp: 7500 });
  });

  it('refuses money in the free text', async () => {
    const response = await claim(
      'engineer',
      concrete(91_000, '2026-02-05', { correctionReason: 'Paid AED 5,000 to the crew' }),
    );

    expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
  });

  it('refuses a future date, a wrong measure and steps out of order', async () => {
    const future = await claim('engineer', concrete(1000, '2999-01-01'));
    const wrong = await claim('engineer', {
      wbsNodeId: LEAVES.concrete.id,
      asOfDate: '2026-02-06',
      manualBp: 100,
    });
    const order = await claim('engineer', {
      wbsNodeId: LEAVES.steps.id,
      asOfDate: '2026-02-06',
      stepsDone: [2],
    });

    expect(future.statusCode).toBe(400);
    expect(wrong.statusCode).toBe(400);
    expect(order.json()).toMatchObject({ code: 'PROGRESS_STEP_ORDER_INVALID' });
  });

  it('a blocked hold point names the releasing party and stores nothing', async () => {
    gate.check.mockRejectedValueOnce(
      new ProgressCommandError('holdPointBlocked', 'A hold point is not released.', {
        clientParams: { holdPoint: 'HP-2', releasingParty: 'supervision_consultant' },
      }),
    );
    const before = await count('progress_entry');

    const response = await claim('engineer', {
      wbsNodeId: LEAVES.steps.id,
      asOfDate: '2026-02-06',
      stepsDone: [1],
    });

    expect(response.json()).toMatchObject({
      code: 'PROGRESS_HOLD_POINT_BLOCKED',
      params: { holdPoint: 'HP-2', releasingParty: 'supervision_consultant' },
    });
    expect(await count('progress_entry')).toBe(before);
    expect(await current(LEAVES.steps.id)).toBeUndefined();
  });
});

describe('which node takes a claim', () => {
  it.each([
    ['a node with children', ROOT_NODE, 'PROGRESS_NODE_NOT_LEAF'],
    ['a leaf without a method', BARE_NODE, 'PROGRESS_NODE_NOT_CONFIGURED'],
    ['an unknown node', randomUUID(), 'REFERENCE_INVALID'],
  ])('refuses %s', async (_name, wbsNodeId, code) => {
    // A node without configuration has no discipline or location, so only a role without those
    // limits can see it at all.
    const response = await claim('manager', { wbsNodeId, asOfDate: '2026-01-10', manualBp: 1 });

    expect(response.json()).toMatchObject({ status: 422, code });
  });
});

describe('who may do what', () => {
  it('the enterer may not verify their own claim, in the service and in the database', async () => {
    const resident = PEOPLE.resident.userId;
    const id = await entered('engineer', concrete(92_000, '2026-02-07'));
    await postgres.adminPool.query('alter table progress_entry disable trigger user');
    await postgres.adminPool.query('update progress_entry set claimed_by = $2 where id = $1', [
      id,
      resident,
    ]);
    await postgres.adminPool.query('alter table progress_entry enable trigger user');

    const response = await decide('resident', id, { status: 'accepted' });
    expect(response.json()).toMatchObject({ status: 422, code: 'SEGREGATION_OF_DUTIES' });

    await expect(
      postgres.adminPool.query(
        `insert into progress_verification
           (tenant_id, project_id, entry_id, wbs_node_id, status, verified_ppm, verified_by,
            verified_by_org_id)
         values ($1, $2, $3, $4, 'accepted', 1, $5, $6)`,
        [TENANT, PROJECT, id, LEAVES.concrete.id, resident, ORG.consultant],
      ),
    ).rejects.toMatchObject({ constraint: 'progress_verification_not_maker' });

    const other = await decide('secondResident', id, { status: 'accepted' });
    expect(other.statusCode, other.body).toBe(201);
  });

  it('the client sees progress but may not enter or verify it', async () => {
    const entry = await claim('client', concrete(1000, '2026-02-08'));

    expect(entry.statusCode).toBe(403);
  });

  it('a contractor may not verify', async () => {
    const id = await entered('engineer', concrete(93_000, '2026-02-08'));

    const response = await decide('manager', id, { status: 'accepted' });

    expect(response.statusCode).toBe(403);
  });

  it('a site engineer of another company cannot reach a leaf that is not theirs', async () => {
    const before = await count('progress_entry');

    const response = await claim('secondEngineer', concrete(95_000, '2026-02-09'));

    expect(response.json()).toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
    expect(await count('progress_entry')).toBe(before);
  });

  it('the main contractor acts for a record-only subcontractor, and nobody else does', async () => {
    const payload = { wbsNodeId: LEAVES.subcontracted.id, asOfDate: '2026-02-09', manualBp: 2500 };

    const outsider = await claim('secondEngineer', payload);
    const main = await claim('engineer', payload);

    expect(outsider.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect(main.statusCode, main.body).toBe(201);
  });

  it.each([
    ['discipline', `discipline = 'mechanical'`, `discipline = 'civil'`],
    ['location', 'lbs_node_id = null', `lbs_node_id = '${LOCATION}'`],
  ])('a leaf outside the role %s is hidden', async (_limit, change, restore) => {
    const update = (set: string) =>
      postgres.adminPool.query(`update wbs_progress_config set ${set} where wbs_node_id = $1`, [
        LEAVES.concrete.id,
      ]);
    await update(change);

    const response = await claim('engineer', concrete(95_000, '2026-02-09'));

    expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    await update(restore);
  });

  it('a suspended party writes nothing', async () => {
    await participantStatus(ORG.main, 'suspended');
    const before = await count('progress_entry');

    const response = await claim('engineer', concrete(96_000, '2026-02-10'));

    expect(response.statusCode).toBe(403);
    expect(await count('progress_entry')).toBe(before);
    await participantStatus(ORG.main, 'active');
  });

  it('a removed party gets "not found"', async () => {
    await participantStatus(ORG.consultant, 'removed');
    const id = await scalar<string>('select id as value from progress_entry limit 1');

    const response = await decide('resident', id, { status: 'accepted' });

    expect(response.statusCode).toBe(404);
    await participantStatus(ORG.consultant, 'active');
  });

  it('an entry of one project is not found through another', async () => {
    const id = await scalar<string>('select id as value from progress_entry limit 1');

    const response = await post(
      'resident',
      `/api/v1/projects/${OTHER_PROJECT}/progress/entries/${id}/verifications`,
      { status: 'accepted' },
    );

    expect(response.statusCode).toBe(404);
  });
});

describe('the database', () => {
  it.each(['progress_entry', 'progress_verification'])('%s is append only', async (table) => {
    for (const statement of [
      `update ${table} set tenant_id = tenant_id`,
      `delete from ${table}`,
      `truncate ${table} cascade`,
    ]) {
      await expect(postgres.adminPool.query(statement)).rejects.toMatchObject({
        constraint: 'progress_append_only',
      });
    }
  });

  it('shows no progress row outside the project of the transaction', async () => {
    const rows = await database.withScope({ tenantId: TENANT, projectId: OTHER_PROJECT }, (tx) =>
      tx.execute('select id from progress_entry'),
    );

    expect(rows.rows).toEqual([]);
  });

  it('refuses a child under a node that has progress entries', async () => {
    await expect(
      postgres.adminPool.query(
        `insert into wbs_nodes
           (tenant_id, project_id, parent_id, node_type, code, name_en, path, depth,
            created_by, updated_by)
         values ($1, $2, $3, 'activity', 'A1', 'A1', '/ROOT/CON/A1', 2, $4, $4)`,
        [TENANT, PROJECT, LEAVES.concrete.id, PEOPLE.manager.userId],
      ),
    ).rejects.toMatchObject({ constraint: 'progress_node_has_entries' });
  });

  it('refuses a method whose step weights do not add up', async () => {
    await expect(
      postgres.adminPool.query(
        `insert into progress_method_step
           (tenant_id, project_id, wbs_node_id, ordinal, name_en, weight_bp)
         values ($1, $2, $3, 3, 'Extra', 1)`,
        [TENANT, PROJECT, LEAVES.steps.id],
      ),
    ).rejects.toMatchObject({ constraint: 'progress_method_step_sum' });
  });
});
