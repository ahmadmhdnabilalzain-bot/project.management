import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import type { WorkflowSnapshot } from '../src/modules/platform/workflow/index.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  scopeFor,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;

const TEMPLATE = 'wf.revisions';
const TWO_STEP = 'wf.revisions_two_step';

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(harness, TEMPLATE, definition(serial(step('review'))));
  await publishTemplate(harness, TWO_STEP, definition(serial(step('review'), step('approve'))));
  await inScope(harness, actor.author, () => Promise.resolve());
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(() => {
  harness.candidates.clear();
  harness.module.locks = true;
  harness.beforeResolve = null;
});

const start = (
  recordId: string,
  previousInstanceId?: string,
  options: { templateKey?: string; projectId?: string } = {},
): Promise<WorkflowSnapshot> =>
  inScope(
    harness,
    actor.author,
    (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: recordId },
        templateKey: options.templateKey ?? TEMPLATE,
        factsPublic: {},
        previousInstanceId,
      }),
    options.projectId,
  );

const decide = (
  snapshot: WorkflowSnapshot,
  stepKey: string,
  outcome: 'approved' | 'revise_and_resubmit' = 'approved',
): Promise<WorkflowSnapshot> =>
  inScope(harness, actor.reviewer, (tx) =>
    harness.engine.decide(tx, {
      actor: actor.reviewer,
      instanceId: snapshot.state.id,
      stepId: stepByKey(snapshot.state, stepKey).id,
      outcome,
      comment: 'As noted.',
    }),
  );

const approved = async (recordId: string, previous?: string): Promise<WorkflowSnapshot> =>
  decide(await start(recordId, previous), 'review');

const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'no error',
    (error: unknown) => (error as { code?: string }).code ?? String(error),
  );

const chainOf = async (recordId: string) =>
  (
    await postgres.adminPool.query<{
      id: string;
      previous_instance_id: string | null;
      status: string;
    }>(
      `select id, previous_instance_id, status from workflow_instance where record_id = $1 order by created_at`,
      [recordId],
    )
  ).rows;

describe('a new revision after a closed approval', () => {
  it('starts revision 2 as a new instance linked to the closed revision 1', async () => {
    const recordId = randomUUID();
    const first = await approved(recordId);
    const second = await start(recordId, first.state.id);

    expect(second.state.id).not.toBe(first.state.id);
    expect(second.state.cycle).toBe(1);
    expect(second.state.previousInstanceId).toBe(first.state.id);
    expect(await chainOf(recordId)).toEqual([
      { id: first.state.id, previous_instance_id: null, status: 'closed' },
      { id: second.state.id, previous_instance_id: first.state.id, status: 'open' },
    ]);
  });

  it('refuses a second open instance of one record', async () => {
    const recordId = randomUUID();
    await start(recordId);
    expect(await codeOf(start(recordId))).toBe('INSTANCE_ALREADY_OPEN');
  });

  it('refuses a previous instance that is not closed', async () => {
    const recordId = randomUUID();
    const open = await start(recordId);
    expect(await codeOf(start(recordId, open.state.id))).toBe('PREVIOUS_INSTANCE_NOT_CLOSED');
  });

  it('refuses to start without naming the closed instance, so the chain never breaks silently', async () => {
    const recordId = randomUUID();
    await approved(recordId);
    expect(await codeOf(start(recordId))).toBe('PREVIOUS_INSTANCE_REQUIRED');
    expect(await chainOf(recordId)).toHaveLength(1);
  });

  it('gives a closed instance at most one successor', async () => {
    const recordId = randomUUID();
    const first = await approved(recordId);
    await approved(recordId, first.state.id);
    expect(await codeOf(start(recordId, first.state.id))).toBe(
      'PREVIOUS_INSTANCE_ALREADY_FOLLOWED',
    );
  });

  it('refuses a link to another record', async () => {
    const other = await approved(randomUUID());
    const recordId = randomUUID();
    expect(await codeOf(start(recordId, other.state.id))).toBe('PREVIOUS_INSTANCE_NOT_CLOSED');
    expect(await chainOf(recordId)).toHaveLength(0);
  });

  it('refuses a link to an instance of another project, or one that does not exist, alike', async () => {
    const recordId = randomUUID();
    const first = await approved(recordId);
    expect(await codeOf(start(recordId, first.state.id, { projectId: IDS.projectA2 }))).toBe(
      'REFERENCE_INVALID',
    );
    expect(await codeOf(start(recordId, randomUUID()))).toBe('REFERENCE_INVALID');
  });

  it('refuses a link to an instance of another tenant', async () => {
    const foreignId = randomUUID();
    await harness.database.withTenant(IDS.tenantB, (tx) =>
      harness.templates.publish(tx, {
        tenantId: IDS.tenantB,
        templateKey: TEMPLATE,
        definition: definition(serial(step('review'))),
        publishedBy: IDS.userAuthor,
      }),
    );
    // The other tenant has its own organisation and participation: nothing of tenant A acts there.
    const foreignAuthor = {
      ...actor.author,
      organisationId: randomUUID(),
      participantId: randomUUID(),
    };
    await postgres.adminPool.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Other contractor', '{main_contractor}')`,
      [foreignAuthor.organisationId, IDS.tenantB],
    );
    await postgres.adminPool.query(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, $4, 'main_contractor', 'active')`,
      [foreignAuthor.participantId, IDS.tenantB, IDS.projectB1, foreignAuthor.organisationId],
    );
    // Its own reviewer: a work item is opened only for a person seated in that project.
    const foreignReviewer = { ...foreignAuthor, userId: randomUUID() };
    await postgres.adminPool.query(
      `insert into users (id, tenant_id, display_name) values ($1, $2, 'Other reviewer')`,
      [foreignReviewer.userId, IDS.tenantB],
    );
    await postgres.adminPool.query(
      `insert into project_members (tenant_id, project_id, user_id, participant_id)
       values ($1, $2, $3, $4)`,
      [IDS.tenantB, IDS.projectB1, foreignReviewer.userId, foreignAuthor.participantId],
    );
    harness.candidates.set('review', [foreignReviewer]);
    const foreign = await harness.database.withScope(
      scopeFor(foreignAuthor, IDS.projectB1, IDS.tenantB),
      (tx) =>
        harness.engine.submit(tx, {
          actor: foreignAuthor,
          record: { type: 'submittal', id: foreignId },
          templateKey: TEMPLATE,
          factsPublic: {},
        }),
    );
    harness.candidates.delete('review');
    expect(await codeOf(start(foreignId, foreign.state.id))).toBe('REFERENCE_INVALID');
  });

  it('holds in the database too: a link across records or projects violates the foreign key', async () => {
    const closed = await approved(randomUUID());
    const open = await start(randomUUID());
    const elsewhere = await start(randomUUID(), undefined, { projectId: IDS.projectA2 });
    for (const target of [open.state.id, elsewhere.state.id]) {
      await expect(
        postgres.adminPool.query(
          `update workflow_instance set previous_instance_id = $1 where id = $2`,
          [closed.state.id, target],
        ),
      ).rejects.toMatchObject({ code: '23503', constraint: 'workflow_instance_previous_fk' });
    }
  });

  it('keeps closed terminal in the database: a closed instance cannot be reopened', async () => {
    const closed = await approved(randomUUID());
    await expect(
      postgres.adminPool.query(
        `update workflow_instance set status = 'open', close_outcome = null where id = $1`,
        [closed.state.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('runs the full flow: submit, revise and resubmit, approve, new revision, approve', async () => {
    const recordId = randomUUID();
    const submitted = await start(recordId, undefined, { templateKey: TWO_STEP });
    const returned = await decide(submitted, 'review', 'revise_and_resubmit');
    expect(returned.state.status).toBe('awaiting_resubmission');

    const resubmitted = await inScope(harness, actor.author, (tx) =>
      harness.engine.resubmit(tx, {
        actor: actor.author,
        instanceId: submitted.state.id,
        factsPublic: {},
      }),
    );
    expect(resubmitted.state.cycle).toBe(2);
    const reviewed = await decide(resubmitted, 'review');
    const closed = await decide(reviewed, 'approve');
    expect([closed.state.status, closed.state.closeOutcome]).toEqual(['closed', 'approved']);

    const revision = await start(recordId, closed.state.id, { templateKey: TWO_STEP });
    const done = await decide(await decide(revision, 'review'), 'approve');
    expect([done.state.status, done.state.closeOutcome]).toEqual(['closed', 'approved']);
    expect((await chainOf(recordId)).map((row) => row.previous_instance_id)).toEqual([
      null,
      closed.state.id,
    ]);
  });
});

describe('concurrent starts', () => {
  const race = async (recordId: string, previous?: string): Promise<string[]> => {
    const results = await Promise.all([
      codeOf(start(recordId, previous)),
      codeOf(start(recordId, previous)),
    ]);
    return results.sort();
  };

  /** Holds both starts between their checks and their insert, so only the database can decide. */
  const bothPastTheChecks = (): void => {
    let arrived = 0;
    let release: () => void = () => undefined;
    const both = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.module.locks = false;
    harness.beforeResolve = () => {
      arrived += 1;
      if (arrived === 2) release();
      return both;
    };
  };

  it.each([
    ['under the record lock', () => undefined],
    ['with no record lock, decided by the unique index', bothPastTheChecks],
  ])('gives one success and one specific conflict %s', async (_name, arrange) => {
    const recordId = randomUUID();
    arrange();
    expect(await race(recordId)).toEqual(['INSTANCE_ALREADY_OPEN', 'no error']);
    expect(await chainOf(recordId)).toHaveLength(1);

    harness.module.locks = true;
    harness.beforeResolve = null;
    const [only] = await chainOf(recordId);
    await decide(
      await inScope(harness, actor.reviewer, (tx) => harness.engine.get(tx, only?.id ?? '')),
      'review',
    );

    arrange();
    expect(await race(recordId, only?.id)).toEqual(['INSTANCE_ALREADY_OPEN', 'no error']);
    expect(await chainOf(recordId)).toHaveLength(2);
  });
});

describe('system withdrawal', () => {
  const withdraw = (instanceId: string, reasonCode: string) =>
    inScope(harness, actor.author, (tx) =>
      harness.engine.systemWithdraw(tx, { instanceId, reasonCode }),
    );

  it('closes an open instance as withdrawn by the system and cancels its work item', async () => {
    const opened = await start(randomUUID());
    const withdrawn = await withdraw(opened.state.id, 'reassigned');
    expect([
      withdrawn.state.status,
      withdrawn.state.closeOutcome,
      withdrawn.state.closedBy,
    ]).toEqual(['closed', 'withdrawn', 'system']);
    const items = await postgres.adminPool.query(
      `select status from work_item where instance_id = $1`,
      [opened.state.id],
    );
    expect(items.rows).toEqual([{ status: 'cancelled' }]);
    const audit = await postgres.adminPool.query(
      `select actor_type, action from audit_event where record_id = $1 order by seq desc limit 1`,
      [opened.state.id],
    );
    expect(audit.rows).toEqual([{ actor_type: 'system', action: 'workflow.withdrawn_by_system' }]);
  });

  it('refuses a reason outside the closed list and an instance already closed', async () => {
    const opened = await start(randomUUID());
    expect(await codeOf(withdraw(opened.state.id, 'because'))).toBe('REFERENCE_INVALID');
    await withdraw(opened.state.id, 'cancelled');
    expect(await codeOf(withdraw(opened.state.id, 'cancelled'))).toBe('INSTANCE_CLOSED');
  });
});
