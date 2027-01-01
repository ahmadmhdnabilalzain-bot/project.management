import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { DueTimerFinder, TimerSweeper } from '../src/modules/platform/workflow/index.js';
import {
  actor,
  only,
  stepAt,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;
let sweeper: TimerSweeper;

const SLA = 'wf.timers.sla';
const DEEMED = 'wf.timers.deemed';
const DAY = 86_400_000;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  // The tick lists timers with the DATABASE clock, so the test clock starts in the past: every timer
  // is already due for the database, and the test moves the service clock to decide what is due for the engine.
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  await publishTemplate(
    harness,
    SLA,
    definition(
      serial(
        step('review', {
          sla: {
            due: { unit: 'calendar_days', amount: 2 },
            reminders: [{ fraction: 0.5 }],
            escalation: [{ role: 'lead', after: { unit: 'calendar_days', amount: 1 } }],
          },
        }),
      ),
    ),
  );
  await publishTemplate(
    harness,
    DEEMED,
    definition(
      serial(
        step('review', {
          allowDeemed: true,
          sla: {
            due: { unit: 'calendar_days', amount: 2 },
            reminders: [],
            escalation: [],
            deemedAfter: { unit: 'calendar_days', amount: 1 },
          },
        }),
      ),
      { deemedBasis: 'template' },
    ),
  );
  sweeper = new TimerSweeper(
    new DueTimerFinder(postgres.timerPool),
    harness.database,
    harness.engine,
    {
      failed: () => undefined,
      parked: () => undefined,
      blocked: () => undefined,
      deemedWithheld: () => undefined,
    },
  );
});

afterAll(async () => {
  await postgres.stop();
});

const submit = (templateKey: string, recordId: string = randomUUID()) =>
  inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
      templateKey,
      factsPublic: {},
    }),
  );

const eventTypes = async (instanceId: string): Promise<string[]> =>
  (
    await postgres.adminPool.query<{ event_type: string }>(
      `select event_type from outbox_event where payload->>'workflow_instance_id' = $1 order by seq`,
      [instanceId],
    )
  ).rows.map((row) => row.event_type);

const advance = (days: number): void => {
  harness.clock.at = new Date(harness.clock.at.getTime() + days * DAY);
};

/** Only the sweep results of one instance's timers, so tests that run in one database do not see each other's. */
const sweepFor = async (timerIds: readonly string[]) =>
  (await sweeper.sweep(1000)).filter((result) => timerIds.includes(result.timerId));

const timerIdsOf = async (instanceId: string): Promise<string[]> =>
  (
    await postgres.adminPool.query<{ id: string }>(
      `select id from workflow_timer_all where instance_id = $1`,
      [instanceId],
    )
  ).rows.map((r) => r.id);

describe('the timer tick and the record hooks', () => {
  it('tells the module about a deemed decision', async () => {
    const { state } = await submit(DEEMED);
    const seen = harness.module.hooks.length;
    advance(4);
    await sweepFor(await timerIdsOf(state.id));

    expect(harness.module.hooks.slice(seen)).toContain('decided:review');
  });
});

describe('the timer tick', () => {
  it('fires a reminder, then the breach, then the escalation, each once and in order', async () => {
    const { state } = await submit(SLA);
    const timers = await timerIdsOf(state.id);
    expect(timers).toHaveLength(3);

    advance(1);
    // Listed in fire order: the reminder is due now, the breach and the escalation are not yet.
    expect((await sweepFor(timers)).map((r) => ('outcome' in r ? r.outcome : 'error'))).toEqual([
      'fired',
      'not_due',
      'not_due',
    ]);
    advance(1);
    await sweepFor(timers);
    advance(1);
    await sweepFor(timers);

    // The reminder fired late on the database clock of this harness, and says by how much.
    const late = await postgres.adminPool.query<{ late: number | null }>(
      `select (payload->>'late_by_seconds')::int as late from outbox_event
        where event_type = 'workflow.step_reminder_due.v1' and payload->>'workflow_instance_id' = $1`,
      [state.id],
    );
    expect(late.rows).toEqual([{ late: expect.any(Number) as number }]);
    expect(await eventTypes(state.id)).toEqual([
      'workflow.step_opened.v1',
      'workflow.step_reminder_due.v1',
      'workflow.sla_breached.v1',
      'workflow.sla_breached.v1',
    ]);
    const levels = (
      await postgres.adminPool.query<{ lvl: number }>(
        `select (payload->>'escalation_level')::int as lvl from outbox_event where event_type = 'workflow.sla_breached.v1' and payload->>'workflow_instance_id' = $1 order by seq`,
        [state.id],
      )
    ).rows.map((row) => row.lvl);
    expect(levels).toEqual([0, 1]);
    const open = await inScope(harness, actor.reviewer, (tx) => harness.engine.get(tx, state.id));
    // Escalation never approves and never changes the assignee.
    expect(open.state.status).toBe('open');
    expect(open.state.steps[0]?.candidates).toHaveLength(1);
  });

  it('is idempotent: a second sweep of the same due timers changes nothing', async () => {
    const { state } = await submit(SLA);
    const timers = await timerIdsOf(state.id);
    advance(3);
    await sweepFor(timers);
    const before = await eventTypes(state.id);
    const second = await sweepFor(timers);
    // The tick role only lists pending timers, so fired ones are not even listed again.
    expect(second).toEqual([]);
    expect(await eventTypes(state.id)).toEqual(before);
  });

  it('records deemed_accepted as the system only where the template provides it, and closes the instance', async () => {
    const { state } = await submit(DEEMED);
    const timers = await timerIdsOf(state.id);
    advance(1);
    expect((await sweepFor(timers)).every((r) => 'outcome' in r && r.outcome !== 'fired')).toBe(
      true,
    );
    advance(2);
    await sweepFor(timers);

    const final = await inScope(harness, actor.reviewer, (tx) => harness.engine.get(tx, state.id));
    expect(final.state.status).toBe('closed');
    expect(final.state.closeOutcome).toBe('deemed_accepted');
    expect(final.state.closedBy).toBe('system');
    const decision = await postgres.adminPool.query(
      `select actor_id, outcome from workflow_decision where instance_id = $1`,
      [state.id],
    );
    expect(decision.rows).toEqual([{ actor_id: null, outcome: 'deemed_accepted' }]);
    const audit = await postgres.adminPool.query(
      `select actor_type, action from audit_event where record_id = $1 order by seq`,
      [state.id],
    );
    expect(audit.rows.at(-1)).toEqual({ actor_type: 'system', action: 'workflow.timer_fired' });
  });

  it('cancels the pending timers of a step that was decided, so none fires afterwards', async () => {
    const { state } = await submit(SLA);
    const timers = await timerIdsOf(state.id);
    harness.candidates.set('review', [actor.reviewer]);
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: state.id,
        stepId: stepAt(state, 0).id,
        outcome: 'approved',
      }),
    );
    const statuses = await postgres.adminPool.query<{ status: string }>(
      `select distinct status from workflow_timer_all where instance_id = $1`,
      [state.id],
    );
    expect(statuses.rows).toEqual([{ status: 'cancelled' }]);
    advance(5);
    expect(await sweepFor(timers)).toEqual([]);
  });

  it('skips an instance that is locked by another transaction (NOWAIT) and fires it on a later pass', async () => {
    const { state } = await submit(SLA);
    const timers = await timerIdsOf(state.id);
    advance(1);
    const holder = await postgres.adminPool.connect();
    try {
      await holder.query('begin');
      await holder.query(`select 1 from workflow_instance where id = $1 for update`, [state.id]);
      const during = await sweepFor(timers);
      expect(during.filter((r) => 'outcome' in r && r.outcome === 'busy').length).toBeGreaterThan(
        0,
      );
    } finally {
      await holder.query('rollback');
      holder.release();
    }
    const after = await sweepFor(timers);
    expect(after.some((r) => 'outcome' in r && r.outcome === 'fired')).toBe(true);
  });

  it('fails closed when the timer scope has lost access to a GRT instance, and leaves the timer pending', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'grt', contractId: null });
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    const { state } = await submit(SLA, recordId);
    const timers = await timerIdsOf(state.id);
    await postgres.adminPool.query(`delete from record_party_grant where record_id = $1`, [
      recordId,
    ]);
    advance(1);

    const results = await sweepFor(timers);
    const outcomes = results.map((r) => ('outcome' in r ? r.outcome : 'error'));
    // The timers are as hidden as their instance, so none tells this scope even whether it is due.
    expect(outcomes).toEqual(['no_access', 'no_access', 'no_access']);
    const pending = await postgres.adminPool.query<{ n: string }>(
      `select count(*) as n from workflow_timer_all where instance_id = $1 and status = 'pending'`,
      [state.id],
    );
    expect(only(pending.rows).n).toBe('3');
  });
});

describe('the tick role', () => {
  it('lists due timers across tenants and can read or write nothing else', async () => {
    const lists = await postgres.timerPool.query<{ n: string }>(
      `select count(*) as n from workflow_timer`,
    );
    expect(Number(only(lists.rows).n)).toBeGreaterThan(0);
    await expect(
      postgres.timerPool.query(`select 1 from workflow_instance limit 1`),
    ).rejects.toThrow(/permission denied/);
    await expect(postgres.timerPool.query(`select 1 from outbox_event limit 1`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      postgres.timerPool.query(`update workflow_timer set status = 'fired'`),
    ).rejects.toThrow(/permission denied/);
    await expect(postgres.timerPool.query(`delete from workflow_timer`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it('sees only pending timers whose time has come', async () => {
    const tenant = IDS.tenantA;
    const future = randomUUID();
    const { state } = await submit(SLA);
    await postgres.adminPool.query(
      `insert into workflow_timer (id, tenant_id, project_id, instance_id, step_id, kind, level, fire_at, status, party_org_id, participant_id)
       values ($1, $2, $3, $4, $5, 'breach', 9, now() + interval '1 day', 'pending', $6, $7)`,
      [
        future,
        tenant,
        IDS.projectA1,
        state.id,
        stepAt(state, 0).id,
        IDS.orgContractor,
        IDS.participantContractor,
      ],
    );
    const seen = await postgres.timerPool.query<{ id: string }>(
      `select id from workflow_timer where id = $1`,
      [future],
    );
    expect(seen.rows).toEqual([]);
    await postgres.adminPool.query(`delete from workflow_timer where id = $1`, [future]);
  });

  it('the app role also has no way to read due timers of another project', async () => {
    const rows = await harness.database.withScope(
      {
        tenantId: IDS.tenantA,
        projectId: IDS.projectA2,
        partyOrgId: IDS.orgContractor,
        participantId: IDS.participantContractor,
      },
      (tx) => tx.execute(sql`select count(*) as n from workflow_timer`),
    );
    expect(rows.rows[0]).toEqual({ n: '0' });
  });
});

// Last: its sweep fires every due timer, which the tick-role tests above count.
describe('the tick and a suspended party', () => {
  it('records a due deemed outcome although the organisation that opened the step was suspended', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'grt', contractId: null });
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    const { state } = await submit(DEEMED, recordId);
    const timers = await timerIdsOf(state.id);
    const setStatus = (status: string) =>
      postgres.adminPool.query(`update participants set status = $1 where organisation_id = $2`, [
        status,
        IDS.orgContractor,
      ]);
    await setStatus('suspended');
    try {
      advance(3);
      await sweepFor(timers);
      const closed = await postgres.adminPool.query(
        `select status, close_outcome from grt_workflow_instance where id = $1`,
        [state.id],
      );
      expect(closed.rows).toEqual([{ status: 'closed', close_outcome: 'deemed_accepted' }]);
    } finally {
      await setStatus('active');
    }
  });
});
