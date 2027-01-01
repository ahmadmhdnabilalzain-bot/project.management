import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { PROBLEM_CODES } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { loadConfig } from '../src/config/index.js';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  WORKFLOW_ASSIGNEE_RESOLVER,
  WORKFLOW_MODULE_REGISTRY,
} from '../src/modules/platform/workflow/workflow.tokens.js';
import type { PrincipalRequest } from '../src/platform/authz/index.js';
import { Database } from '../src/platform/database/database.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;
let app: NestFastifyApplication;
let principal: Principal | undefined;

const reviewer: Principal = {
  userId: actor.reviewer.userId,
  tenantId: IDS.tenantA,
  orgId: actor.reviewer.organisationId,
  partyType: 'consultant',
  partyTypeId: 'supervision_consultant',
  assignments: [
    {
      roleId: 'resident_engineer',
      scope: { level: 'project', projectId: IDS.projectA1 },
      disciplines: ['GEN'],
      locationPrefixes: ['/site'],
    },
  ],
};

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  // An idempotency key belongs to a user row.
  await postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Reviewer') on conflict (id) do nothing`,
    [actor.reviewer.userId, IDS.tenantA],
  );
  harness = createHarness(postgres);
  await publishTemplate(harness, 'wf.http', definition(serial(step('review'))));
  await publishTemplate(
    harness,
    'wf.http.two',
    definition(serial(step('review'), step('approve'))),
  );

  const config = loadConfig({
    DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    // The test support owns the pool and closes it, so the app must not.
    .useValue({
      withTenant: harness.database.withTenant.bind(harness.database),
      withScope: harness.database.withScope.bind(harness.database),
    })
    .overrideProvider(WORKFLOW_MODULE_REGISTRY)
    .useValue({ forRecordType: () => harness.module })
    .overrideProvider(WORKFLOW_ASSIGNEE_RESOLVER)
    .useValue({
      resolve: () =>
        Promise.resolve([
          { userId: actor.reviewer.userId, organisationId: actor.reviewer.organisationId },
          { userId: actor.reviewer2.userId, organisationId: actor.reviewer2.organisationId },
        ]),
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      if (principal !== undefined) {
        // As the session does: the principal and the scope of its seat on the route's project.
        const target = request as PrincipalRequest;
        target.principal = principal;
        target.scope = {
          tenantId: IDS.tenantA,
          projectId: IDS.projectA1,
          partyOrgId: actor.reviewer.organisationId,
          participantId: actor.reviewer.participantId,
        };
      }
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await postgres.stop();
});

async function openInstance(templateKey: string) {
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey,
      factsPublic: {},
    }),
  );
  return { instanceId: snapshot.state.id, step: stepByKey(snapshot.state, 'review') };
}

const openStep = async () => (await openInstance('wf.http')).step;

const post = (stepId: string, rowVersion: number, payload: object, key: string = randomUUID()) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/projects/${IDS.projectA1}/workflow/steps/${stepId}/decisions`,
    headers: { 'idempotency-key': `"${key}"`, 'if-match': `"${String(rowVersion)}"` },
    payload,
  });

describe('POST a step decision', () => {
  it('records the decision, answers with the new ETag and replays for the same key', async () => {
    principal = reviewer;
    const open = await openStep();
    const key = randomUUID();

    const first = await post(open.id, open.rowVersion, { outcome: 'approved' }, key);
    const again = await post(open.id, open.rowVersion, { outcome: 'approved' }, key);

    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ id: open.id, status: 'decided', outcome: 'approved' });
    expect(first.headers.etag).toBe(`"${String(first.json<{ rowVersion: number }>().rowVersion)}"`);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('does not replay a stored answer to a caller who has since lost the role', async () => {
    principal = reviewer;
    const open = await openStep();
    const key = randomUUID();
    await post(open.id, open.rowVersion, { outcome: 'approved' }, key);
    principal = { ...reviewer, assignments: [] };

    const replay = await post(open.id, open.rowVersion, { outcome: 'approved' }, key);

    expect(replay.statusCode).toBe(404);
  });

  it('does not replay a stored answer to a caller who can no longer read the record', async () => {
    principal = reviewer;
    const open = await openStep();
    const key = randomUUID();
    await post(open.id, open.rowVersion, { outcome: 'approved' }, key);
    harness.module.unreadableFor = [reviewer.userId];
    try {
      const replay = await post(open.id, open.rowVersion, { outcome: 'approved' }, key);

      expect(replay.statusCode).toBe(404);
    } finally {
      harness.module.unreadableFor = [];
    }
  });

  it('answers a hidden record and an unknown step with the same body', async () => {
    principal = reviewer;
    const open = await openStep();
    const unknown = await post(randomUUID(), 1, { outcome: 'approved' });
    harness.module.unreadableFor = [reviewer.userId];
    try {
      const hidden = await post(open.id, open.rowVersion, { outcome: 'approved' });

      const body = (response: typeof hidden) => {
        const {
          requestId: _requestId,
          instance: _instance,
          ...rest
        } = response.json<Record<string, unknown>>();
        return rest;
      };
      expect(hidden.statusCode).toBe(404);
      expect(body(hidden)).toEqual(body(unknown));
    } finally {
      harness.module.unreadableFor = [];
    }
  });

  it('replays the stored answer after the record came back in a new cycle', async () => {
    principal = reviewer;
    const { instanceId, step: open } = await openInstance('wf.http.two');
    const key = randomUUID();
    const first = await post(open.id, open.rowVersion, { outcome: 'approved' }, key);
    const second = stepByKey(
      (await inScope(harness, actor.reviewer, (tx) => harness.engine.get(tx, instanceId))).state,
      'approve',
    );
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId,
        stepId: second.id,
        outcome: 'rejected',
        comment: 'As noted.',
      }),
    );
    await inScope(harness, actor.author, (tx) =>
      harness.engine.resubmit(tx, { actor: actor.author, instanceId, factsPublic: {} }),
    );

    const again = await post(open.id, open.rowVersion, { outcome: 'approved' }, key);
    const fresh = await post(open.id, open.rowVersion, { outcome: 'approved' });

    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(fresh.statusCode).toBe(404);
  });

  it('takes no signature id from a client: only the server makes a signature', async () => {
    principal = reviewer;
    const open = await openStep();

    const response = await post(open.id, open.rowVersion, {
      outcome: 'approved',
      signatureEventId: randomUUID(),
    });

    expect(response.statusCode).toBe(400);
  });

  it('answers 409 for a version that is no longer current', async () => {
    principal = reviewer;
    const open = await openStep();

    const response = await post(open.id, open.rowVersion + 1, { outcome: 'approved' });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: PROBLEM_CODES.staleVersion });
  });

  it('answers 401 to an anonymous caller', async () => {
    const open = await openStep();
    principal = undefined;

    const response = await post(open.id, open.rowVersion, { outcome: 'approved' });

    expect(response.statusCode).toBe(401);
  });

  it('answers 404 to a signed-in caller with no role on the record', async () => {
    const open = await openStep();
    principal = { ...reviewer, assignments: [] };

    const response = await post(open.id, open.rowVersion, { outcome: 'approved' });

    expect(response.statusCode).toBe(404);
  });
});

describe('POST a step decision with a comment', () => {
  it.each([
    ['a blank one', '  ', 400, 'VALIDATION_FAILED'],
    ['one over the limit', 'x'.repeat(4001), 400, 'VALIDATION_FAILED'],
    ['one that states an amount', 'Add AED 25,000.', 422, 'MONEY_IN_TEXT'],
    ['one that shows nothing', '\u200B\u2060', 400, 'VALIDATION_FAILED'],
    ['one with a direction override', 'Grid \u202E A', 400, 'VALIDATION_FAILED'],
    ['one with a lone surrogate', 'Grid \uD800 A', 400, 'VALIDATION_FAILED'],
  ])('refuses %s', async (_case, comment, status, code) => {
    principal = reviewer;
    const open = await openStep();

    const response = await post(open.id, open.rowVersion, { outcome: 'approved', comment });

    expect([response.statusCode, response.json<{ code: string }>().code]).toEqual([status, code]);
  });
});
