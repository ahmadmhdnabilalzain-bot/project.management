/**
 * A signed step decision over HTTP, with a test record module: what is signed is what is decided,
 * a decision that fails leaves no signature and no audit, and a recall at the same time does not
 * deadlock. `signature-decision-session.integration.test.ts` runs it through the real session.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { PROBLEM_CODES, type SignatureChallengeResponse } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { canonicalBytes } from '@pm/signature-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { loadConfig } from '../src/config/index.js';
import {
  definition,
  group,
  serial,
  step,
} from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  WORKFLOW_ASSIGNEE_RESOLVER,
  WORKFLOW_MODULE_REGISTRY,
} from '../src/modules/platform/workflow/workflow.tokens.js';
import type {
  Authentication,
  SignableRecordPort,
  StepUpPort,
} from '../src/modules/signatures/ports.js';
import { SignableRecords } from '../src/modules/signatures/services/signable-records.js';
import { SIGNER_DIRECTORY, SIGNING_STEP_UP } from '../src/modules/signatures/signature.tokens.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { type PrincipalRequest, StepUpRequiredError } from '../src/platform/authz/index.js';
import { KEY_PORT } from '../src/platform/crypto/crypto.tokens.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import type { KeyPort } from '../src/platform/crypto/key-port.js';
import { Database } from '../src/platform/database/database.js';
import {
  actor,
  createHarness,
  grant,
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
let principal: Principal;
/** False makes the step-up check refuse, as for an old sign-in. */
let signedInRecently = true;
/** Held by a test to stop a signature at the moment it is sealed, with its locks taken. */
let sealGate: { entered: () => void; release: Promise<undefined> } | undefined;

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

const keys = new DevelopmentKeyPort(randomBytes(32));
const gatedKeys: KeyPort = Object.assign(Object.create(keys) as DevelopmentKeyPort, {
  async sign(...args: Parameters<KeyPort['sign']>) {
    const gate = sealGate;
    sealGate = undefined;
    gate?.entered();
    await gate?.release;
    return keys.sign(...args);
  },
});

const audit = new AuditWriter();

/** The sign-in as the real check reports it, with its event in the tenant's chain. */
const stepUp: StepUpPort = {
  require: async (request: PrincipalRequest, level) => {
    if (!signedInRecently) throw new StepUpRequiredError(level);
    const eventId = randomUUID();
    await harness.database.withTenant(IDS.tenantA, (tx) =>
      audit.record(tx, {
        actorType: 'user',
        actorId: request.principal?.userId ?? principal.userId,
        action: 'auth.stepup.reauthenticated',
        recordType: 'auth_event',
        recordId: eventId,
      }),
    );
    const authentication: Authentication = {
      authTime: new Date(),
      acr: 'pm-mfa',
      amr: [],
      issuerClass: 'platform',
      sidHash: 'f'.repeat(64),
      eventId,
      identity: { issuer: 'https://idp.example.test/realms/pm', subject: 'subject-0001' },
    };
    return authentication;
  },
};

const post = (
  url: string,
  rowVersion: number,
  payload: object,
  key: string = randomUUID(),
  extra: Record<string, string> = {},
) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/projects/${IDS.projectA1}${url}`,
    headers: { 'idempotency-key': `"${key}"`, 'if-match': `"${String(rowVersion)}"`, ...extra },
    payload,
  });

/** Stands in for the submittals' port, so that the engine's test module is what is signed. */
const testPort: SignableRecordPort = {
  recordType: 'submittal',
  recordClass: 'GRT',
  revocationApprovals: 1,
  load: (_tx, { recordId, stepId, outcome, commentSha256 }) => {
    const open = records.get(recordId);
    if (open === undefined) return Promise.resolve(undefined);
    return Promise.resolve({
      recordType: 'submittal',
      recordId,
      ref: 'SUB-0012',
      projectId: IDS.projectA1,
      rowVersion: 1,
      snapshot: canonicalBytes({ outcome, commentSha256 }),
      snapshotSchemaVersion: 1,
      attachments: [],
      fullyVisible: true,
      context: { workflowInstanceId: open, stepId, cycle: 1, outcome },
      intents: ['approve_record', 'reject_record', 'return_record'],
    });
  },
};

/** The instance each record runs on, which the record port names. */
const records = new Map<string, string>();

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  await postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Reviewer') on conflict (id) do nothing`,
    [actor.reviewer.userId, IDS.tenantA],
  );
  harness = createHarness(postgres);
  harness.candidates.set('wide', [actor.reviewer, actor.reviewer2]);
  await publishTemplate(harness, 'wf.sign', definition(serial(step('review'))));
  await postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Second reviewer')
       on conflict (id) do nothing`,
    [actor.reviewer2.userId, IDS.tenantA],
  );
  await publishTemplate(harness, 'wf.pair', definition(serial(step('wide'))));
  // Whoever prepared may not check.
  await publishTemplate(
    harness,
    'wf.maker',
    definition(
      serial(step('prepare'), step('wide', { constraints: { actorNot: ['step:prepare.actor'] } })),
    ),
  );
  // Two steps at once, and only the reviewer may take the second.
  await publishTemplate(
    harness,
    'wf.strand',
    definition([group('all', step('wide'), step('narrow'))]),
  );

  const config = loadConfig({
    DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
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
        ]),
    })
    .overrideProvider(KEY_PORT)
    .useValue(gatedKeys)
    .overrideProvider(SignableRecords)
    .useValue({ register: () => undefined, find: () => testPort })
    .overrideProvider(SIGNING_STEP_UP)
    .useValue(stepUp)
    .overrideProvider(SIGNER_DIRECTORY)
    .useValue({
      describe: () =>
        Promise.resolve({
          idpIssuer: 'https://idp.example.test/realms/pm',
          idpSub: 'subject-0001',
          roleKey: 'resident_engineer',
          name: { nameEn: 'Test Signer', nameAr: null, jobTitle: null },
        }),
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const target = request as PrincipalRequest;
      // Two people at once: the second says who it is, since `principal` is one for the process.
      target.principal =
        request.headers['x-test-second'] === undefined
          ? principal
          : { ...principal, userId: actor.reviewer2.userId };
      target.scope = {
        tenantId: IDS.tenantA,
        projectId: IDS.projectA1,
        partyOrgId: actor.reviewer.organisationId,
        participantId: actor.reviewer.participantId,
      };
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await postgres.stop();
});

beforeEach(async () => {
  // Every test is the same person: their earlier requests leave the route's one minute window.
  // The limit counts challenges in the audit chain, which nobody may change: the superuser moves
  // the earlier tests' out of the one minute window.
  await postgres.adminPool.query(
    `alter table audit_event disable trigger audit_event_no_update_delete;
     update audit_event set occurred_at = occurred_at - interval '2 minutes'
      where action = 'signature.challenge_created'
        and occurred_at > clock_timestamp() - interval '1 minute';
     alter table audit_event enable always trigger audit_event_no_update_delete`,
  );
  principal = reviewer;
  signedInRecently = true;
  sealGate = undefined;
});

async function openRecord(templateKey = 'wf.sign', stepKey = 'review') {
  const recordId = randomUUID();
  await grant(postgres, 'submittal', recordId, actor.reviewer.organisationId);
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
      templateKey,
      factsPublic: {},
    }),
  );
  records.set(recordId, snapshot.state.id);
  return { recordId, instanceId: snapshot.state.id, step: stepByKey(snapshot.state, stepKey) };
}

type Opened = Awaited<ReturnType<typeof openRecord>>;

const challengeBody = (open: Opened, change: object = {}) => ({
  recordType: 'submittal',
  recordId: open.recordId,
  stepId: open.step.id,
  intentCode: 'approve_record',
  outcome: 'approved',
  ...change,
});

const ask = (open: Opened, change: object = {}) =>
  post('/signatures/challenges', 1, challengeBody(open, change));

async function challenged(open: Opened, change: object = {}): Promise<string> {
  const response = await ask(open, change);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<SignatureChallengeResponse>().challengeId;
}

const signature = (challengeId: string) => ({
  challengeId,
  localeShown: 'en',
  mark: { kind: 'none', sha256: null },
  client: {
    appVersion: '1.0.0',
    platformClass: 'desktop',
    browserFamily: 'chromium',
    osFamily: 'linux',
    installId: 'install-1',
    deviceTime: '2026-12-23T08:00:00.000Z',
  },
});

const decide = (
  open: Opened,
  challengeId: string,
  change: object = {},
  version: number = open.step.rowVersion,
) =>
  post(`/workflow/steps/${open.step.id}/decisions`, version, {
    outcome: 'approved',
    signature: signature(challengeId),
    ...change,
  });

const count = async (sql: string, values: unknown[]): Promise<number> => {
  const { rows } = await postgres.adminPool.query<{ n: number }>(sql, values);
  return rows[0]?.n ?? 0;
};

/** No signature, no `signature.created` audit, the challenge unused and the step still open. */
async function expectNothingSigned(open: Opened): Promise<void> {
  expect(
    await count('select count(*)::int as n from grt_signature_event where record_id = $1', [
      open.recordId,
    ]),
  ).toBe(0);
  expect(
    await count(
      `select count(*)::int as n from audit_event
        where action = 'signature.created' and record_id = $1`,
      [open.recordId],
    ),
  ).toBe(0);
  expect(
    await count(
      `select count(*)::int as n from grt_signature_challenge
        where record_id = $1 and consumed_at is not null`,
      [open.recordId],
    ),
  ).toBe(0);
  const after = await inScope(harness, actor.reviewer, (tx) =>
    harness.engine.get(tx, open.instanceId),
  );
  expect(stepByKey(after.state, 'review').status).toBe('open');
}

describe('a signed decision', () => {
  it('writes the signature and its audit event after the decision, in one chain', async () => {
    const open = await openRecord();
    const response = await decide(open, await challenged(open));

    expect(response.statusCode, response.body).toBe(200);
    const { rows } = await postgres.adminPool.query<{ action: string }>(
      `select action from audit_event
        where action in ('workflow.decide', 'signature.created')
          and record_id in ($1, $2) order by seq`,
      [open.recordId, open.instanceId],
    );
    expect(rows.map((row) => row.action)).toEqual(['workflow.decide', 'signature.created']);
  });

  it.each([
    ['another comment', { comment: 'Something else.' }],
    ['a comment where none was signed', { comment: 'Added after the fact.' }],
    ['another outcome', { outcome: 'for_information' }],
  ])('refuses %s than was signed, and signs nothing', async (_name, change) => {
    const open = await openRecord();
    const challengeId = await challenged(open);

    const response = await decide(open, challengeId, change);

    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: PROBLEM_CODES.staleVersion });
    await expectNothingSigned(open);
  });

  it('leaves no signature and no audit when the decision itself fails', async () => {
    const open = await openRecord();
    const challengeId = await challenged(open);

    const response = await decide(open, challengeId, {}, open.step.rowVersion + 1);

    expect(response.statusCode, response.body).toBe(409);
    await expectNothingSigned(open);
  });

  it('asks for a fresh sign-in and signs nothing without one', async () => {
    const open = await openRecord();
    const challengeId = await challenged(open);
    signedInRecently = false;

    const response = await decide(open, challengeId);

    expect(response.statusCode, response.body).toBe(401);
    expect(response.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    await expectNothingSigned(open);
  });

  it('refuses a person whose role is denied `signature:create`, who may still decide', async () => {
    const open = await openRecord();
    const challengeId = await challenged(open);
    principal = {
      ...reviewer,
      assignments: reviewer.assignments.map((a) => ({ ...a, deny: ['signature:create'] })),
    };

    const asked = await ask(open);
    const response = await decide(open, challengeId);

    expect(asked.statusCode, asked.body).toBe(403);
    expect(response.statusCode, response.body).toBe(403);
    await expectNothingSigned(open);
  });

  it('refuses the challenge of another step', async () => {
    const open = await openRecord();
    const other = await openRecord();
    const challengeId = await challenged(other);

    const response = await decide(open, challengeId);

    expect(response.statusCode, response.body).toBe(404);
    await expectNothingSigned(open);
  });

  it('lets a recall wait for the signer instead of deadlocking with it', async () => {
    const open = await openRecord();
    const challengeId = await challenged(open);
    const reached = Promise.withResolvers<undefined>();
    const held = Promise.withResolvers<undefined>();
    sealGate = {
      entered: () => {
        reached.resolve(undefined);
      },
      release: held.promise,
    };

    const signing = decide(open, challengeId).then((response) => response);
    await reached.promise;
    const recall = inScope(harness, actor.author, (tx) =>
      harness.engine.recall(tx, { actor: actor.author, instanceId: open.instanceId }),
    ).then(
      () => 'recalled',
      (error: unknown) => (error as { rule?: string; code?: string }).rule ?? String(error),
    );
    await waitForALockWaiter();
    held.resolve(undefined);

    const [response, recalled] = await Promise.all([signing, recall]);
    expect(response.statusCode, response.body).toBe(200);
    // Refused by the engine's rules, never by a database deadlock.
    expect(recalled).not.toContain('deadlock');
    expect(recalled).not.toBe('recalled');
  });

  it('signs nothing for a step that a recall took first', async () => {
    const open = await openRecord();
    const challengeId = await challenged(open);
    await inScope(harness, actor.author, (tx) =>
      harness.engine.recall(tx, { actor: actor.author, instanceId: open.instanceId }),
    );

    const response = await decide(open, challengeId);

    expect(response.statusCode, response.body).toBeGreaterThanOrEqual(404);
    expect(response.statusCode).toBeLessThan(500);
    expect(
      await count('select count(*)::int as n from grt_signature_event where record_id = $1', [
        open.recordId,
      ]),
    ).toBe(0);
  });
});

async function waitForALockWaiter(): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (
      (await count(
        `select count(*)::int as n from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
        [],
      )) > 0
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Nobody waited for a lock.');
}

describe('asking to sign', () => {
  it('answers with what the signer is shown', async () => {
    const open = await openRecord();

    const response = await ask(open, { comment: '  Checked.\r\nProceed.  ' });

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({
      ref: 'SUB-0012',
      outcome: 'approved',
      comment: 'Checked.\nProceed.',
      intent: { code: 'approve_record', version: 1 },
      signer: { nameEn: 'Test Signer' },
      files: [],
    });
  });

  it('refuses a missing required comment before anyone signs', async () => {
    const open = await openRecord();

    const response = await ask(open, {
      outcome: 'revise_and_resubmit',
      intentCode: 'return_record',
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: PROBLEM_CODES.decisionCommentRequired });
  });

  it('refuses an amount in a comment before anyone signs', async () => {
    const open = await openRecord();

    const response = await ask(open, { comment: 'Approved, but AED 5,000 extra.' });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.body).not.toContain('5,000');
  });

  it('refuses an intent that does not fit the outcome', async () => {
    const open = await openRecord();

    const response = await ask(open, { intentCode: 'reject_record' });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('refuses a record that the step is not of', async () => {
    const open = await openRecord();
    const other = await openRecord();

    const response = await ask(open, { recordId: other.recordId });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('answers 404 to a person who may not see the step', async () => {
    const open = await openRecord();
    principal = { ...reviewer, assignments: [] };

    const response = await ask(open);

    expect(response.statusCode, response.body).toBe(404);
  });

  it('asks for a fresh sign-in before anything is shown', async () => {
    const open = await openRecord();
    signedInRecently = false;

    const response = await ask(open);

    expect(response.statusCode, response.body).toBe(401);
    expect(response.json()).toMatchObject({ code: 'STEP_UP_REQUIRED', params: { acr: 'pm-mfa' } });
  });

  it('needs the version of the record the signer read', async () => {
    const open = await openRecord();

    const stale = await post('/signatures/challenges', 9, challengeBody(open));
    const missing = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${IDS.projectA1}/signatures/challenges`,
      payload: challengeBody(open),
    });

    expect(stale.statusCode, stale.body).toBe(409);
    expect(missing.statusCode, missing.body).toBe(428);
  });

  it('counts what the person asked in other companies and projects too', async () => {
    const open = await openRecord();
    // Challenges of this person whose rows this company cannot read, in the chain like any other.
    for (let i = 0; i < 10; i += 1) {
      await harness.database.withTenant(IDS.tenantA, (tx) =>
        audit.record(tx, {
          actorType: 'user',
          actorId: actor.reviewer.userId,
          action: 'signature.challenge_created',
          recordType: 'submittal',
          recordId: randomUUID(),
        }),
      );
    }

    const response = await ask(open);

    expect(response.statusCode, response.body).toBe(429);
  });

  it('takes ten requests a minute from a person, then refuses', async () => {
    const open = await openRecord();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i += 1) statuses.push((await ask(open)).statusCode);

    expect(statuses).toEqual([...Array<number>(10).fill(201), 429, 429]);
    const refused = await ask(open);
    const wait = Number(refused.headers['retry-after']);
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(60);
  });
});

describe('asking to sign what the decision would refuse', () => {
  it('refuses a maker who would check their own step, before any sign-in', async () => {
    const open = await openRecord('wf.maker', 'prepare');
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: open.instanceId,
        stepId: open.step.id,
        outcome: 'approved',
      }),
    );
    const { state } = await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.get(tx, open.instanceId),
    );
    signedInRecently = false;

    const response = await ask({ ...open, step: stepByKey(state, 'wide') });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: PROBLEM_CODES.segregationOfDuties });
  });

  it('refuses a decision that would leave another step with nobody', async () => {
    const open = await openRecord('wf.strand', 'wide');
    signedInRecently = false;

    const response = await ask(open);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'DECISION_WOULD_STRAND_STEP' });
  });
});

describe('what changes between the challenge and the decision', () => {
  it('refuses a step that was reassigned to somebody else, and signs nothing', async () => {
    const open = await openRecord();
    const challengeId = await challenged(open);
    harness.candidates.set('review', [actor.reviewer2]);
    try {
      await inScope(harness, actor.author, (tx) =>
        harness.engine.reassign(tx, {
          actor: actor.author,
          instanceId: open.instanceId,
          stepId: open.step.id,
          reason: 'Away on leave.',
        }),
      );
    } finally {
      harness.candidates.delete('review');
    }

    // As a client that read the step again: only the assignment can refuse it now.
    const { state } = await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.get(tx, open.instanceId),
    );
    const response = await decide(open, challengeId, {}, stepByKey(state, 'review').rowVersion);

    expect(response.statusCode, response.body).toBe(403);
    await expectNothingSigned(open);
  });

  it('lets one of two people who sign the same step at once, and refuses the other', async () => {
    const open = await openRecord('wf.pair', 'wide');
    const mine = await challenged(open);
    const second = { 'x-test-second': '1' };
    const theirs = await post(
      '/signatures/challenges',
      1,
      challengeBody(open),
      randomUUID(),
      second,
    );
    expect(theirs.statusCode, theirs.body).toBe(201);
    const reached = Promise.withResolvers<undefined>();
    const held = Promise.withResolvers<undefined>();
    sealGate = {
      entered: () => {
        reached.resolve(undefined);
      },
      release: held.promise,
    };

    const first = decide(open, mine).then((response) => response);
    await reached.promise;
    const other = post(
      `/workflow/steps/${open.step.id}/decisions`,
      open.step.rowVersion,
      {
        outcome: 'approved',
        signature: signature(theirs.json<SignatureChallengeResponse>().challengeId),
      },
      randomUUID(),
      second,
    ).then((response) => response);
    await waitForALockWaiter();
    held.resolve(undefined);
    const [won, lost] = await Promise.all([first, other]);

    expect(won.statusCode, won.body).toBe(200);
    expect(lost.statusCode, lost.body).toBe(409);
    expect(
      await count('select count(*)::int as n from grt_signature_event where record_id = $1', [
        open.recordId,
      ]),
    ).toBe(1);
  });
});
