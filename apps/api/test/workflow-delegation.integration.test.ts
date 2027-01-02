import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CompanyPeopleRepository } from '../src/modules/tenancy/repositories/company-people.repository.js';
import { OpenReviewSteps } from '../src/modules/tenancy/services/open-review-steps.js';
import { DelegationRepository } from '../src/modules/platform/workflow/persistence/delegation-repository.js';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { civilDate } from '../src/platform/calendar/civil-date.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * Steps that open while a delegation runs, through the real engine and database (ADR-0014 D2). The
 * only candidate is the reviewer; their colleague holds the step through the delegation alone.
 */

let postgres: WorkflowPostgres;
let harness: Harness;

const KEY = 'wf.delegation';
const chain = definition(serial(step('review', { clarification: { max: 1 } })));
const NOW = new Date('2026-12-07T08:00:00.000Z');

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  harness.clock.at = NOW;
  await publishTemplate(harness, KEY, chain);
});

beforeEach(async () => {
  await rows('delete from workflow_delegation', []);
});

afterAll(async () => {
  await postgres.stop();
});

const rows = async <T extends object>(query: string, params: unknown[]): Promise<T[]> =>
  (await postgres.adminPool.query<T>(query, params)).rows;

const delegate = (dates: { from?: string; to?: string; template?: string } = {}) =>
  rows(
    `insert into workflow_delegation
       (tenant_id, owner_org_id, delegator_user_id, delegate_user_id, starts_on, ends_on,
        template_key, project_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      IDS.tenantA,
      IDS.orgConsultant,
      IDS.userReviewer,
      IDS.userReviewer2,
      dates.from ?? '2026-12-07',
      dates.to ?? '2026-12-09',
      dates.template ?? null,
      IDS.projectA1,
    ],
  );

async function submitted() {
  const { state } = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey: KEY,
      factsPublic: {},
    }),
  );
  return { instanceId: state.id, stepId: state.steps[0]?.id ?? '' };
}

const holders = async ({ stepId }: { stepId: string }): Promise<string[]> =>
  (
    await rows<{ owner_user_id: string }>(
      `select owner_user_id from work_item where step_id = $1 and status = 'open'
        order by owner_user_id`,
      [stepId],
    )
  ).map((row) => row.owner_user_id);

const approve = (ids: { instanceId: string; stepId: string }) =>
  inScope(harness, actor.reviewer2, (tx) =>
    harness.engine.decide(tx, { ...ids, actor: actor.reviewer2, outcome: 'approved' }),
  );

describe('a step that opens while a delegation runs', () => {
  it('is judged for a delegate by the template version it ran on, even once a newer one drops it', async () => {
    const key = 'wf.delegation.history';
    await publishTemplate(harness, key, chain);
    await delegate();
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: randomUUID() },
        templateKey: key,
        factsPublic: {},
      }),
    );
    await publishTemplate(harness, key, definition(serial(step('approve'))));
    const old = state.steps[0];
    const actedFor = (templateVersion: number) =>
      inScope(harness, actor.reviewer2, (tx) =>
        harness.engine.actingFor(
          tx,
          // The instance as a resubmission leaves it: on the newer version.
          { ...state, templateVersion: state.templateVersion + 1 },
          { key: 'review', candidates: old?.candidates ?? [], templateVersion },
          actor.reviewer2,
        ),
      );

    await expect(actedFor(state.templateVersion)).resolves.toBe(IDS.userReviewer);
    await expect(actedFor(state.templateVersion + 1)).resolves.toBeNull();
  });

  it('is held by the delegator alone, and the delegate decides it for them', async () => {
    await delegate();
    const ids = await submitted();
    // No copy: removing the only reviewer is still refused, whoever stands in for them.
    expect(await holders(ids)).toEqual([IDS.userReviewer]);
    await expect(
      new OpenReviewSteps(harness.database, new CompanyPeopleRepository()).requireNoneOnSeats(
        IDS.tenantA,
        IDS.orgConsultant,
        [
          {
            projectId: IDS.projectA1,
            participantId: actor.reviewer.participantId,
            userId: IDS.userReviewer,
          },
        ],
      ),
    ).rejects.toMatchObject({ rule: 'OPEN_STEP_HELD_ALONE' });

    await approve(ids);

    expect(
      await rows(`select actor_id, acting_for_user_id from workflow_decision where step_id = $1`, [
        ids.stepId,
      ]),
    ).toEqual([{ actor_id: IDS.userReviewer2, acting_for_user_id: IDS.userReviewer }]);
    expect(await holders(ids)).toEqual([]);
  });

  it('lets the delegate put a question for the delegator', async () => {
    await delegate();
    const ids = await submitted();

    await inScope(harness, actor.reviewer2, (tx) =>
      harness.engine.requestClarification(tx, {
        ...ids,
        actor: actor.reviewer2,
        comment: 'Which grid line?',
      }),
    );

    expect(await holders(ids)).toEqual([IDS.userAuthor]);
  });

  it('gives nothing once the delegator has left the project', async () => {
    await delegate();
    const leave = (at: string | null) =>
      rows(`update project_members set deleted_at = $1 where user_id = $2 and project_id = $3`, [
        at,
        IDS.userReviewer,
        IDS.projectA1,
      ]);
    const ids = await submitted();
    await leave(NOW.toISOString());
    try {
      await expect(approve(ids)).rejects.toMatchObject({ rule: 'NOT_ASSIGNEE' });
    } finally {
      await leave(null);
    }
  });

  it('reads no delegation once their company is no longer active on the project', async () => {
    await delegate();
    const inForce = () =>
      inScope(harness, actor.reviewer, (tx) =>
        new DelegationRepository().inForce(tx, IDS.orgConsultant, civilDate('2026-12-07'), null),
      );
    const set = (status: string) =>
      rows(`update participants set status = $1 where id = $2`, [
        status,
        actor.reviewer.participantId,
      ]);

    expect(await inForce()).toHaveLength(1);
    await set('removed');
    try {
      expect(await inForce()).toEqual([]);
    } finally {
      await set('active');
    }
  });

  it('cannot be ended from another project', async () => {
    await delegate();
    const [row] = await rows<{ id: string }>('select id from workflow_delegation', []);
    const end = (projectId: string) =>
      inScope(
        harness,
        actor.reviewer,
        (tx) =>
          new DelegationRepository().revoke(tx, projectId, row?.id ?? '', IDS.userReviewer, NOW),
        projectId,
      );

    expect(await end(IDS.projectA2)).toBeNull();
    expect(await end(IDS.projectA1)).not.toBeNull();
  });

  it.each([
    ['has not started', { from: '2026-12-08' }],
    ['has ended', { from: '2026-12-01', to: '2026-12-06' }],
    ['is for another workflow', { template: 'wf.other' }],
  ])('gives the colleague nothing when the delegation %s', async (_why, dates) => {
    await delegate(dates);

    const ids = await submitted();

    expect(await holders(ids)).toEqual([IDS.userReviewer]);
    await expect(approve(ids)).rejects.toMatchObject({ rule: 'NOT_ASSIGNEE' });
  });
});
