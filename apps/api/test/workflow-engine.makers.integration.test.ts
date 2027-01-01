import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import type {
  ActorContext,
  SubmitCommand,
  WorkflowSnapshot,
} from '../src/modules/platform/workflow/index.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  only,
  publishTemplate,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;

const TEMPLATE = 'wf.makers';
const OTHER = 'wf.makers_other';
const DROPPED = 'wf.makers_dropped';
const review = step('review', { constraints: { actorNot: ['instance.submitter'] } });
const full = definition(serial(step('prepare'), review));

/** A second person of the submitting organisation. */
const colleague: ActorContext = { ...actor.author, userId: IDS.userReviewer2 };
/** The reviewer's user, acting for another organisation on the same project. */
const elsewhere: ActorContext = { ...actor.client, userId: IDS.userReviewer };

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(harness, TEMPLATE, full);
  await publishTemplate(harness, OTHER, full);
  await publishTemplate(harness, DROPPED, full);
  // The colleague works for the author's company here. A person holds one seat on a project, and a
  // work item is opened only for a seated person.
  await postgres.adminPool.query(
    `update project_members set participant_id = $1 where project_id = $2 and user_id = $3`,
    [colleague.participantId, IDS.projectA1, colleague.userId],
  );
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(() => {
  harness.candidates.clear();
  harness.candidates.set('review', [actor.author, colleague, actor.reviewer]);
});

const submit = (
  recordId: string,
  extra: Partial<SubmitCommand> = {},
  who: ActorContext = actor.author,
): Promise<WorkflowSnapshot> =>
  inScope(harness, who, (tx) =>
    harness.engine.submit(tx, {
      actor: who,
      record: { type: 'submittal', id: recordId },
      templateKey: TEMPLATE,
      factsPublic: {},
      ...extra,
    }),
  );

const decide = (
  snapshot: WorkflowSnapshot,
  stepKey: string,
  who: ActorContext = actor.reviewer,
  outcome: 'approved' | 'rejected' = 'approved',
): Promise<WorkflowSnapshot> =>
  inScope(harness, who, (tx) =>
    harness.engine.decide(tx, {
      actor: who,
      instanceId: snapshot.state.id,
      stepId: stepByKey(snapshot.state, stepKey).id,
      outcome,
      comment: 'As noted.',
    }),
  );

const resubmit = (snapshot: WorkflowSnapshot, who: ActorContext): Promise<WorkflowSnapshot> =>
  inScope(harness, who, (tx) =>
    harness.engine.resubmit(tx, { actor: who, instanceId: snapshot.state.id, factsPublic: {} }),
  );

const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'no error',
    (error: unknown) => (error as { code?: string }).code ?? String(error),
  );

describe('maker-checker across cycles and revisions, in the database', () => {
  it('bars everyone who submitted a cycle, after a reload from the rows', async () => {
    const first = await submit(randomUUID());
    const returned = await decide(first, 'prepare', actor.reviewer, 'rejected');
    const second = await resubmit(returned, colleague);
    const prepared = await decide(second, 'prepare');

    expect(await codeOf(decide(prepared, 'review', actor.author))).toBe('SEGREGATION_OF_DUTIES');
    expect(await codeOf(decide(prepared, 'review', colleague))).toBe('SEGREGATION_OF_DUTIES');
    const row = only(
      (
        await postgres.adminPool.query<{ submitter_ids: string[] }>(
          `select submitter_ids from workflow_instance where id = $1`,
          [first.state.id],
        )
      ).rows,
    );
    expect(row.submitter_ids).toEqual([actor.author.userId, colleague.userId]);
  });

  it('bars the submitters of an earlier revision of the record', async () => {
    const recordId = randomUUID();
    const first = await submit(recordId);
    await decide(await decide(first, 'prepare'), 'review');
    const revision = await submit(recordId, { previousInstanceId: first.state.id }, colleague);
    const prepared = await decide(revision, 'prepare');

    expect(await codeOf(decide(prepared, 'review', actor.author))).toBe('SEGREGATION_OF_DUTIES');
  });

  it('keeps the three-person rule when the module forgets it on resubmission', async () => {
    harness.candidates.set('prepare', [actor.reviewer]);
    const first = await submit(randomUUID(), {
      extraConstraints: [{ stepKey: 'review', actorNot: ['step:prepare.actor'] }],
    });
    const returned = await decide(first, 'prepare', actor.reviewer, 'rejected');
    const prepared = await decide(await resubmit(returned, actor.author), 'prepare');

    expect(await codeOf(decide(prepared, 'review'))).toBe('SEGREGATION_OF_DUTIES');
  });

  it('refuses a resubmission when the new version dropped a constrained step', async () => {
    const first = await submit(randomUUID(), {
      templateKey: DROPPED,
      extraConstraints: [{ stepKey: 'review', actorNot: ['step:prepare.actor'] }],
    });
    const returned = await decide(first, 'prepare', actor.reviewer, 'rejected');
    await publishTemplate(harness, DROPPED, definition(serial(step('prepare'))));

    expect(await codeOf(resubmit(returned, actor.author))).toBe('TEMPLATE_INVALID');
  });
});

describe('which template a submission runs on', () => {
  it('is the current published version, whatever the caller asks for', async () => {
    await publishTemplate(harness, OTHER, full);
    const asked = { templateKey: OTHER, templateVersion: 1 } as Partial<SubmitCommand>;

    expect((await submit(randomUUID(), asked)).state.templateVersion).toBe(2);
  });

  it('cannot change the template key between revisions of a record', async () => {
    const recordId = randomUUID();
    const first = await submit(recordId);
    await decide(await decide(first, 'prepare'), 'review');

    expect(
      await codeOf(submit(recordId, { templateKey: OTHER, previousInstanceId: first.state.id })),
    ).toBe('REFERENCE_INVALID');
  });
});

describe('the organisation a submission is taken back for', () => {
  /** The submitter's account, now acting for the consultant, who can see the record. */
  const moved: ActorContext = { ...actor.reviewer, userId: actor.author.userId };

  it('refuses a recall by the submitter acting for another organisation', async () => {
    const { state } = await submit(randomUUID());
    const recall = (who: ActorContext) =>
      inScope(harness, who, (tx) =>
        harness.engine.recall(tx, { actor: who, instanceId: state.id }),
      );
    await expect(recall(moved)).rejects.toHaveProperty('rule', 'NOT_SUBMITTER');
    expect((await recall(actor.author)).state.closeOutcome).toBe('withdrawn');
  });

  it('refuses withdrawing a returned record for another organisation', async () => {
    const returned = await decide(
      await submit(randomUUID()),
      'prepare',
      actor.reviewer,
      'rejected',
    );
    const withdraw = inScope(harness, moved, (tx) =>
      harness.engine.withdraw(tx, { actor: moved, instanceId: returned.state.id }),
    );
    await expect(withdraw).rejects.toHaveProperty('rule', 'NOT_SUBMITTER');
  });
});

describe('the organisation a decision is made for', () => {
  it('refuses the same user acting for another organisation', async () => {
    const snapshot = await submit(randomUUID());

    await expect(decide(snapshot, 'prepare', elsewhere)).rejects.toMatchObject({
      rule: 'NOT_ASSIGNEE',
    });
  });

  it('records the organisation on the decision row, and only for a person', async () => {
    const decided = await decide(await submit(randomUUID()), 'prepare');
    const row = only(
      (
        await postgres.adminPool.query<{ actor_organisation_id: string }>(
          `select actor_organisation_id from workflow_decision where instance_id = $1`,
          [decided.state.id],
        )
      ).rows,
    );
    expect(row.actor_organisation_id).toBe(actor.reviewer.organisationId);
    await expect(
      postgres.adminPool.query(
        `insert into workflow_decision (tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, outcome, decided_at)
         select tenant_id, project_id, instance_id, id, 'review', 1, $2, 'approved', now()
           from workflow_step where instance_id = $1 and step_key = 'review'`,
        [decided.state.id, actor.reviewer.userId],
      ),
    ).rejects.toThrow(/workflow_decision_actor_organisation/);
  });
});
