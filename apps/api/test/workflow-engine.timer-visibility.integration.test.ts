import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  joinContract,
  scopeFor,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';
import { instanceWithTimer, publishSlaTemplate, TIMER_TABLES } from './support/workflow-timers.js';

/**
 * A timer's deadline and ids are readable only by those who can read its instance, and what the
 * tick writes about it only by the scope that scheduled it (rule R9, one class per table).
 */
let postgres: WorkflowPostgres;
let harness: Harness;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishSlaTemplate(harness);
  await joinContract(postgres, IDS.participantContractor);
  await joinContract(postgres, IDS.participantConsultant);
});

afterAll(async () => {
  await postgres.stop();
});

afterEach(async () => {
  await postgres.adminPool.query(`delete from ${TIMER_TABLES.con}`);
  await postgres.adminPool.query(`delete from ${TIMER_TABLES.grt}`);
});

const conTimer = async (): Promise<string> => {
  const recordId = randomUUID();
  harness.module.register(recordId, { recordClass: 'con', contractId: IDS.contract });
  return (await instanceWithTimer(postgres, harness, 'con', recordId)).timerId;
};

const outsiders = {
  'a party outside the contract': () => scopeFor(actor.client),
  'its own organisation as another participant': () => ({
    ...scopeFor(actor.author),
    participantId: IDS.participantClient,
  }),
  'a scope that names no party': () => ({ tenantId: IDS.tenantA, projectId: IDS.projectA1 }),
};

type Scope = Parameters<Harness['database']['withScope']>[0];

const run = (scope: Scope, statement: SQL) =>
  harness.database.withScope(scope, async (tx) => (await tx.execute(statement)).rowCount);

const counts = async (scope: Scope, timerId: string) => [
  await run(scope, sql`select 1 from con_workflow_timer where id = ${timerId}`),
  await run(scope, sql`select 1 from workflow_timer_all where id = ${timerId}`),
  await run(scope, sql`select 1 from workflow_timer_attempt where timer_id = ${timerId}`),
];

const snapshotOf = async (timerId: string): Promise<readonly unknown[]> => {
  const { rows } = await postgres.adminPool.query<Record<string, unknown>>(
    `select t.status, a.attempts, a.next_attempt_at, a.parked_at, a.last_error_code
       from con_workflow_timer t join workflow_timer_attempt a on a.timer_id = t.id
      where t.id = $1`,
    [timerId],
  );
  return rows;
};

describe('the timer of a contract record', () => {
  let timerId: string;

  beforeEach(async () => {
    timerId = await conTimer();
  });

  it('is read with its bookkeeping by the scope that scheduled it', async () => {
    expect(await counts(scopeFor(actor.author), timerId)).toEqual([1, 1, 1]);
  });

  it('is read without its bookkeeping by another party to the contract', async () => {
    expect(await counts(scopeFor(actor.reviewer), timerId)).toEqual([1, 1, 0]);
    expect(
      await run(
        scopeFor(actor.reviewer),
        sql`update workflow_timer_attempt set next_attempt_at = now() where timer_id = ${timerId}`,
      ),
    ).toBe(0);
  });

  for (const [who, scope] of Object.entries(outsiders)) {
    describe(`seen by ${who}`, () => {
      it('shows no timer and no bookkeeping', async () => {
        expect(await counts(scope(), timerId)).toEqual([0, 0, 0]);
      });

      it.each([
        ['cancelled', `update con_workflow_timer set status = 'cancelled' where id = `],
        [
          'postponed',
          `update workflow_timer_attempt set next_attempt_at = now() + interval '100 years' where timer_id = `,
        ],
        ['parked', `update workflow_timer_attempt set parked_at = now() where timer_id = `],
      ])('cannot be %s', async (_, statement) => {
        const before = await snapshotOf(timerId);
        expect(await run(scope(), sql`${sql.raw(statement)}${timerId}`)).toBe(0);
        expect(await snapshotOf(timerId)).toEqual(before);
      });

      it('accepts no bookkeeping row written in another scope’s name', async () => {
        await expect(
          run(
            scope(),
            sql`insert into workflow_timer_attempt (timer_id, tenant_id, project_id, party_org_id, participant_id)
                values (${randomUUID()}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.orgContractor}, ${IDS.participantContractor})`,
          ),
        ).rejects.toHaveProperty('cause.code', '42501');
      });
    });
  }

  it.each(['con_workflow_timer', 'workflow_timer_attempt'])(
    'cannot be deleted from %s by the application, even by its own scope',
    async (table) => {
      await expect(
        run(scopeFor(actor.author), sql`delete from ${sql.identifier(table)}`),
      ).rejects.toHaveProperty('cause.code', '42501');
    },
  );
});

describe('the timer of a granted record', () => {
  it('is read by a granted organisation and by no other', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'grt', contractId: null });
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
    const { timerId } = await instanceWithTimer(postgres, harness, 'grt', recordId);
    const seenBy = (scope: Scope) =>
      run(scope, sql`select 1 from workflow_timer_all where id = ${timerId}`);

    expect(await seenBy(scopeFor(actor.reviewer))).toBe(1);
    expect(await seenBy(scopeFor(actor.client))).toBe(0);
  });
});

describe('the bookkeeping row', () => {
  it('is made with its timer, empty, and leaves with it', async () => {
    const timerId = await conTimer();
    const row = () =>
      postgres.adminPool.query(`select * from workflow_timer_attempt where timer_id = $1`, [
        timerId,
      ]);

    expect((await row()).rows).toEqual([
      {
        timer_id: timerId,
        tenant_id: IDS.tenantA,
        project_id: IDS.projectA1,
        party_org_id: IDS.orgContractor,
        participant_id: IDS.participantContractor,
        attempts: 0,
        next_attempt_at: null,
        parked_at: null,
        last_error_code: null,
      },
    ]);
    await postgres.adminPool.query(`delete from con_workflow_timer where id = $1`, [timerId]);
    expect((await row()).rows).toEqual([]);
  });

  it('takes only an error code from the list', async () => {
    const timerId = await conTimer();
    await expect(
      run(
        scopeFor(actor.author),
        sql`update workflow_timer_attempt set last_error_code = 'the reviewer is away' where timer_id = ${timerId}`,
      ),
    ).rejects.toHaveProperty('cause.constraint', 'workflow_timer_attempt_error_code_valid');
  });

  it('is read through a view that applies the reader’s own policies', async () => {
    const { rows } = await postgres.adminPool.query<{ reloptions: string[] | null }>(
      `select reloptions from pg_class where relname = 'workflow_timer_all'`,
    );
    expect(rows).toEqual([{ reloptions: ['security_invoker=true'] }]);
  });
});
