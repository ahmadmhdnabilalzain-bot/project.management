/** The reminders: one for each offset as its day comes, none while a question waits. */
import { randomUUID } from 'node:crypto';
import { clientDecisionReminderDueV1, type DecisionDetail } from '@pm/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  decisionReminderRun,
  listAwaitedAs,
} from '../../src/modules/client-decisions/decision.reminder.job.js';
import { decisionNotifications } from '../../src/modules/client-decisions/decision.notifications.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import {
  call,
  fixture,
  run,
  startStoryWith,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import { recordingLogger } from '../events/support.js';

const BASE = '/client-decisions';

async function sent(): Promise<DecisionDetail> {
  const made = await call('manager', 'POST', BASE, {
    body: {
      titleEn: `Floor finish ${randomUUID()}`,
      category: 'finish_selection',
      responseKind: 'answer',
      lang: 'en',
      addressedOrganisationId: IDS.client,
      dueDate: '2099-03-16', // a Monday
      dueReasonCode: 'no_programme_link',
      description: 'Which one?',
      effectAreas: ['programme'],
      lateEffectText: 'The floor waits.',
      lateEffectLang: 'en',
    },
  });
  expect(made.statusCode, made.body).toBe(201);
  const draft = made.json<DecisionDetail>();
  const response = await call('manager', 'POST', `${BASE}/${draft.id}/submit`, {
    body: {},
    version: draft.rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DecisionDetail>();
}

/** The login of the jobs that list what is due, as production makes it. */
let timer: Pool;

/** One hourly run, as it would go on `day`. */
async function runOn(day: string): Promise<unknown> {
  const job = decisionReminderRun({
    database: fixture.database,
    listAwaited: listAwaitedAs(timer),
    outbox: new Outbox(),
    clock: { now: () => new Date(`${day}T06:00:00Z`) },
    logger: recordingLogger(),
  });
  return job({ signal: new AbortController().signal, state: {} as never });
}

async function offsetsOf(id: string): Promise<number[]> {
  const { rows } = await run(
    'select offset_days from client_decision_reminders where decision_id = $1 order by at',
    [id],
  );
  return (rows as { offset_days: number }[]).map((row) => row.offset_days);
}

beforeAll(async () => {
  await startStoryWith();
  const url = new URL(fixture.postgres.adminPool.options.connectionString ?? '');
  timer = new Pool({
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.slice(1),
    user: 'pm_timer',
    password: 'pm_timer_dev',
    max: 2,
  });
});
afterAll(async () => {
  await timer.end();
  await stopStory();
});

it('lets the job login read no words of a decision', async () => {
  await expect(timer.query('select title_en from client_decisions')).rejects.toThrow(
    'permission denied',
  );
});

describe('the reminders of a decision', () => {
  it('go out once for each offset, five and two working days before and on the day', async () => {
    const { id } = await sent();

    await runOn('2099-03-06');
    expect(await offsetsOf(id)).toEqual([]);
    await runOn('2099-03-09');
    await runOn('2099-03-10');
    expect(await offsetsOf(id)).toEqual([5]);
    await runOn('2099-03-12');
    await runOn('2099-03-16');
    expect(await offsetsOf(id)).toEqual([5, 2, 0]);
    // Overdue is a mark on the decision, not another reminder.
    await runOn('2099-03-17');
    expect(await offsetsOf(id)).toEqual([5, 2, 0]);

    const { rows } = await run(
      `select count(*)::int as n from outbox_event where event_type = $1
         and payload->>'decision_id' = $2`,
      [clientDecisionReminderDueV1.type, id],
    );
    expect(rows[0]).toEqual({ n: 3 });
  });

  it('sends the nearest one only to a decision found late', async () => {
    const { id } = await sent();
    await runOn('2099-03-13');
    expect(await offsetsOf(id)).toEqual([2]);
  });

  it('reaches those of the company asked who may decide, and nobody else', async () => {
    const { id } = await sent();
    const [type] = decisionNotifications(fixture.database, recordingLogger());
    if (type === undefined) throw new Error('No notification type is registered.');
    const event = {
      envelope: { tenantId: IDS.tenantA, projectId: IDS.projectA1 },
      payload: { decision_id: id, owner_org_id: IDS.contractor, offset_days: 2 },
    };
    const told = await fixture.database.withTenant(IDS.tenantA, (tx) =>
      type.recipients({ tx, event: event as never }),
    );
    expect(told).toEqual([{ userId: userOf('developer'), organisationId: IDS.client }]);
  });

  it('waits while a question is open', async () => {
    const decision = await sent();
    const asked = await call('developer', 'POST', `${BASE}/${decision.id}/question`, {
      body: { question: 'Honed or polished?' },
      version: decision.rowVersion,
    });
    expect(asked.statusCode, asked.body).toBe(200);
    await runOn('2099-03-09');
    expect(await offsetsOf(decision.id)).toEqual([]);
  });
});
