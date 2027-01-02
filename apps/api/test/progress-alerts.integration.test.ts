/**
 * The delay rules (M04-5a, design live-progress-report.md §4) over the demo tower: the evaluation
 * job, the consumer, the life of an alert and who reads which.
 */
import { progressAlertListSchema, type ProgressAlert } from '@pm/contracts';
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { progressAlertConsumer } from '../src/modules/progress/alerts/alert.consumer.js';
import { alertEvaluationRun } from '../src/modules/progress/alerts/alert-evaluation.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import {
  type DemoHarness,
  packageNode,
  startProgressDemo,
  TODAY,
} from './support/progress-demo.js';
import { ORG, type Person, PROJECT, TENANT } from './support/progress-scenario.js';

/** The demo package that was planned to start long ago and has no claim. */
const UNSTARTED = packageNode('wp-security-elv');

let harness: DemoHarness;

beforeAll(async () => {
  harness = await startProgressDemo();
  // Hand the package that has not started to the second contractor: one alert of its own.
  await harness.postgres.adminPool.query(
    'update wbs_progress_config set responsible_org_id = $2 where wbs_node_id = $1',
    [UNSTARTED, ORG.second],
  );
}, 120_000);

afterAll(async () => {
  await harness.stop();
});

/** 10:00 in Dubai, `days` after today. */
const morning = (days = 0): Date => new Date(`${addDays(dubaiDateOf(new Date()), days)}T06:00:00Z`);

async function evaluate(at: Date = morning(), logger = recordingLogger()) {
  const run = alertEvaluationRun(harness.database, logger, {
    now: () => at,
    findTenant: () => Promise.resolve(TENANT),
  });
  let cursor: string | undefined;
  return run({
    signal: new AbortController().signal,
    state: {
      read: () => Promise.resolve(cursor),
      write: (value) => {
        cursor = value;
        return Promise.resolve();
      },
    },
  });
}

async function alerts(person: Person): Promise<ProgressAlert[]> {
  const response = await harness.get(person, 'alerts');
  expect(response.statusCode, response.body).toBe(200);
  return progressAlertListSchema.strict().parse(response.json()).data;
}

const eventsOf = (type: string) =>
  harness.scalar<number>('select count(*)::int as value from outbox_event where event_type = $1', [
    type,
  ]);

const openCount = () =>
  harness.scalar<number>(`select count(*)::int as value from progress_alert where state = 'open'`);

describe('the evaluation of the delay rules', () => {
  it('does nothing in the night of Dubai', async () => {
    // 21:00 UTC is 01:00 in Dubai.
    const counts = await evaluate(new Date(`${TODAY}T21:00:00Z`));

    expect(counts).toMatchObject({ projects: 0, raised: 0 });
    await expect(openCount()).resolves.toBe(0);
  });

  it('raises the alerts of the tower once, worst first, each with its event', async () => {
    const first = await evaluate();
    const second = await evaluate();

    expect(first).toMatchObject({ failed: 0, cleared: 0 });
    expect(second).toMatchObject({ raised: 0, escalated: 0, cleared: 0 });
    const open = await openCount();
    expect(open).toBeGreaterThan(1);
    await expect(eventsOf('progress_alert.raised.v1')).resolves.toBe(open);
    // Whatever the number of alerts, the run says once that there is something to tell.
    await expect(eventsOf('progress_alert_run.recorded.v1')).resolves.toBe(1);
    const ranks = (await alerts('client')).map((alert) =>
      ['missed', 'at_risk', 'watch'].indexOf(alert.severity),
    );
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('says that the whole project is behind, as the overview does', async () => {
    const project = (await alerts('client')).filter((alert) => alert.subjectType === 'project');

    // Certified 54.51 against planned 60.85: 6.34 points behind.
    expect(project).toMatchObject([
      { ruleKey: 'project.behind', subjectId: PROJECT, subjectCode: null },
    ]);
  });

  it('names the activity and the company that carries it out', async () => {
    const leaf = (await alerts('client')).filter((alert) => alert.subjectType === 'leaf');

    expect(leaf).toMatchObject([
      {
        ruleKey: 'activity.start_late',
        severity: 'at_risk',
        subjectId: UNSTARTED,
        subjectCode: 'WP-SECURITY-ELV',
        responsibleOrgId: ORG.second,
        responsibleOrgName: 'Org second',
      },
    ]);
    expect(leaf[0]?.facts.workingDaysLate).toBeGreaterThan(3);
  });

  it('warns of the milestone that is expected after its date', async () => {
    const found = (await alerts('client')).filter((alert) => alert.subjectType === 'milestone');

    expect(found).toMatchObject([{ ruleKey: 'milestone.at_risk', subjectCode: 'MS-03' }]);
  });

  it('shows another contractor its own activities only, and nothing of the whole project', async () => {
    // An alert on an activity of the main contractor, which the second one must not read.
    const other = packageNode('wp-facade');
    await harness.postgres.adminPool.query(
      `insert into progress_alert
       select (jsonb_populate_record(a, jsonb_build_object(
                 'id', gen_random_uuid(), 'subject_id', $2::uuid, 'responsible_org_id', $3::uuid))).*
         from progress_alert a where a.subject_id = $1`,
      [UNSTARTED, other, ORG.main],
    );
    const theirs = await alerts('secondManager');
    const main = await alerts('manager');

    expect(theirs.map((alert) => alert.subjectId)).toEqual([UNSTARTED]);
    expect(main.map((alert) => alert.subjectType).sort()).toEqual([
      'leaf',
      'leaf',
      'milestone',
      'project',
    ]);
    await harness.postgres.adminPool.query('delete from progress_alert where subject_id = $1', [
      other,
    ]);
  });
});

describe('the life of an alert', () => {
  const stateOf = (id: string) =>
    harness.scalar<string>('select state as value from progress_alert where id = $1', [id]);

  it('stays open for a day after its cause is gone, and closes on the second', async () => {
    const alert = (await alerts('client')).find((one) => one.subjectId === UNSTARTED);
    if (alert === undefined) throw new Error('The unstarted package has no alert.');
    await harness.entered('manager', { wbsNodeId: UNSTARTED, asOfDate: TODAY, manualBp: 500 });

    await evaluate(morning(1));
    await evaluate(morning(1));
    const afterOneDay = await stateOf(alert.id);
    const counts = await evaluate(morning(2));

    expect(afterOneDay).toBe('open');
    expect(counts).toMatchObject({ cleared: 1 });
    await expect(stateOf(alert.id)).resolves.toBe('cleared');
    await expect(eventsOf('progress_alert.cleared.v1')).resolves.toBe(1);
    expect((await alerts('client')).map((one) => one.id)).not.toContain(alert.id);
  });
});

describe('a change to a milestone', () => {
  /** Activity and project alerts that a run counted as gone for a day. */
  const quieted = () =>
    harness.scalar<number>(
      `select count(*)::int as value from progress_alert
        where subject_type <> 'milestone' and state = 'open' and clear_streak > 0`,
    );

  it('judges the milestones only, and leaves the other alerts as they are', async () => {
    const response = await harness.post('manager', `/api/v1/projects/${PROJECT}/milestones`, {
      code: 'MS-NEW',
      kind: 'contractual',
      nameEn: 'A milestone added later',
      plannedDate: addDays(dubaiDateOf(new Date()), -5),
    });

    expect(response.statusCode, response.body).toBe(201);
    await expect(quieted()).resolves.toBe(0);
    expect((await alerts('client')).map((one) => one.subjectCode)).toContain('MS-NEW');
  });
});

describe('the consumer', () => {
  it('judges the project again when its figures change', async () => {
    await harness.postgres.adminPool.query('delete from progress_alert');
    const consumer = progressAlertConsumer(() => morning());
    const keys = new InMemoryEventKeys();
    keys.rotateTo('k1');
    const { rows } = await harness.postgres.adminPool.query<{
      id: string;
      aggregate_type: string;
      aggregate_id: string;
      payload: Record<string, unknown>;
      actor_id: string;
    }>(
      `select id, aggregate_type, aggregate_id, payload, actor_id from outbox_event
        where event_type = 'progress.entry_recorded.v1' order by seq desc limit 1`,
    );
    const [event] = rows;
    if (event === undefined) throw new Error('No claim event to deliver.');
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: 'progress.entry_recorded.v1',
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: { type: 'user', id: event.actor_id },
    });

    const outcome = await runConsumerDelivery(
      {
        database: harness.database,
        keys: keys.verifyOnly(),
        clock: { now: () => new Date() },
        logger: recordingLogger(),
      },
      consumer,
      envelope,
    );

    expect(outcome).toBe('applied');
    await expect(openCount()).resolves.toBeGreaterThan(0);
  });
});

describe('what an evaluation costs', () => {
  /** The statements that change alerts during one evaluation. */
  async function alertUpdates(at: Date): Promise<number> {
    const query = vi.spyOn(pg.Client.prototype, 'query');
    try {
      await evaluate(at);
      const texts = query.mock.calls.map(([first]) =>
        typeof first === 'string' ? first : ((first as { text?: string }).text ?? ''),
      );
      return texts.filter((text) => /^\s*update "progress_alert"/i.test(text)).length;
    } finally {
      query.mockRestore();
    }
  }

  it('writes the alerts that moved on in one statement, and none that did not', async () => {
    await evaluate(morning(7));
    const unchanged = await alertUpdates(morning(7));
    const later = await alertUpdates(morning(14));

    await expect(openCount()).resolves.toBeGreaterThan(1);
    expect(unchanged).toBe(0);
    expect(later).toBe(1);
  });

  it('lets one evaluation of a project run at a time', async () => {
    const holder = await harness.postgres.adminPool.connect();
    const waiting = () =>
      harness.scalar<number>(
        `select count(*)::int as value from pg_locks where locktype = 'advisory' and not granted`,
      );
    const key = `progress_alerts:${PROJECT}`;
    await holder.query('select pg_advisory_lock(hashtextextended($1, 0))', [key]);
    const running = evaluate(morning(14));
    try {
      await vi.waitFor(
        async () => {
          expect(await waiting()).toBe(1);
        },
        { timeout: 5000 },
      );
    } finally {
      await holder.query('select pg_advisory_unlock(hashtextextended($1, 0))', [key]);
      holder.release();
      await running;
    }
  });
});
