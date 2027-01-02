/**
 * The dates of a submittal after it was sent, through the real application: asking for more time,
 * answering, moving the review's date, the job for a late resubmission, and who may do and see what.
 */
import type { SubmittalDates, SubmittalListResponse } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  listOverdueAs,
  overdueRun,
} from '../../src/modules/document-control/submittals/dates/overdue.job.js';
import { submittalDateNotifications } from '../../src/modules/document-control/submittals/dates/date.notifications.js';
import { addDays, civilDate, dubaiDateOf } from '../../src/platform/calendar/civil-date.js';
import type { ConsumedEvent } from '../../src/platform/events/consumers/handler.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { recordingLogger } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  asCompany,
  BASE,
  call,
  COMMENT,
  decide,
  deliver,
  fixture,
  join,
  read,
  run,
  sendNextRevision,
  sent,
  startWorld,
  stopWorld,
  userOf,
  users,
  type Person,
} from '../support/submittal-world.js';

const daysAfter = (day: string, days: number) => addDays(civilDate(day), days);

/** The login the worker lists due records with. */
let timerPool: pg.Pool;

beforeAll(async () => {
  await startWorld();
  await join('lead');
  await join('controller');
  const url = new URL(fixture.postgres.adminPool.options.connectionString ?? '');
  timerPool = new pg.Pool({
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.slice(1),
    user: 'pm_timer',
    password: 'pm_timer_dev',
    max: 2,
  });
});
afterAll(async () => {
  await timerPool.end();
  await stopWorld();
});

const url = (id: string) => `${BASE}/submittals/${id}/dates`;

async function dates(who: Person, id: string): Promise<SubmittalDates> {
  const response = await call(who, 'GET', url(id));
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDates>();
}

async function change(who: Person, id: string, body: object, version?: number) {
  const at = version ?? (await dates('engineer', id)).version;
  return call(who, 'POST', url(id), { body, version: at });
}

async function changed(who: Person, id: string, body: object): Promise<SubmittalDates> {
  const response = await change(who, id, body);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDates>();
}

/** Sent, checked by the contractor and sent back by the consultant. */
async function sentBack(): Promise<{ id: string; dueOn: string }> {
  const id = await sent();
  await decide('checker', id, { outcome: 'approved' });
  await decide('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
  await deliver();
  const dueOn = (await dates('engineer', id)).resubmission.current;
  if (dueOn === null) throw new Error('A returned submittal has a date to come back.');
  return { id, dueOn };
}

/** The first Saturday after a day: never a working day of the default calendar. */
function saturdayAfter(day: string): string {
  let next = daysAfter(day, 1);
  while (new Date(`${next}T00:00:00Z`).getUTCDay() !== 6) next = daysAfter(next, 1);
  return next;
}

const reason = 'The slip resistance test is booked for next week.';
const ask = (date: string) => ({ change: 'requestExtension', date, reason });
const give = (date: string) => ({ change: 'setResubmitBy', date, reason });

describe('the date to send a submittal again', () => {
  it('stays as signed until somebody with the right moves it, and keeps both', async () => {
    const { id, dueOn } = await sentBack();
    const later = daysAfter(dueOn, 7);
    const open = await dates('engineer', id);
    expect(open).toMatchObject({
      resubmission: { first: dueOn, current: dueOn },
      resubmissionOverdue: false,
      pendingRequest: null,
      changes: [],
      actions: ['requestExtension'],
    });
    expect((await dates('resident', id)).actions).toEqual(['setResubmitBy']);

    const asked = await changed('engineer', id, ask(later));
    expect(asked.pendingRequest).toMatchObject({ date: later, reason });
    expect(asked.resubmission.current).toBe(dueOn);
    expect(asked.actions).toEqual([]);
    expect((await dates('resident', id)).actions).toEqual(['answerExtension', 'setResubmitBy']);

    const granted = await changed('resident', id, { change: 'grantExtension' });
    expect(granted).toMatchObject({
      resubmission: { first: dueOn, current: later },
      pendingRequest: null,
    });
    expect(granted.changes).toMatchObject([
      { kind: 'extension_requested', dateBefore: dueOn, dateAfter: later, reason },
      { kind: 'extension_granted', dateBefore: dueOn, dateAfter: later, reason: null },
    ]);
    // Companies are named, people are not.
    expect(JSON.stringify(granted.changes)).not.toContain(userOf('resident'));

    // The record, the register and My Work show the date in force.
    const record = await read('engineer', id);
    expect(record.resubmissionDueOn).toBe(later);
    const work = await call('engineer', 'GET', '/api/v1/me/work-items?limit=100');
    expect(work.statusCode, work.body).toBe(200);
    expect(work.body).toContain(`${later}T19:59:59`);
  });

  it('is left alone by a refusal', async () => {
    const { id, dueOn } = await sentBack();
    await changed('engineer', id, ask(daysAfter(dueOn, 7)));

    const refused = await changed('resident', id, { change: 'refuseExtension', reason });

    expect(refused.resubmission.current).toBe(dueOn);
    expect(refused.pendingRequest).toBeNull();
    expect(refused.changes.map((entry) => entry.kind)).toEqual([
      'extension_requested',
      'extension_refused',
    ]);
  });

  it('refuses a date or a reason the rules do not take, and a second request', async () => {
    const { id, dueOn } = await sentBack();
    const today = dubaiDateOf(new Date());

    for (const date of [dueOn, daysAfter(dueOn, -1), saturdayAfter(dueOn), daysAfter(today, 190)]) {
      const response = await change('engineer', id, ask(date));
      expect(response.statusCode, `${date} ${response.body}`).toBe(400);
    }
    const priced = await change('engineer', id, {
      ...ask(daysAfter(dueOn, 7)),
      reason: 'The variation costs AED 40,000.',
    });
    expect(priced.statusCode, priced.body).toBe(422);
    const nothingAsked = await change('resident', id, { change: 'grantExtension' });
    expect(nothingAsked.statusCode, nothingAsked.body).toBe(422);
    await changed('engineer', id, ask(daysAfter(dueOn, 7)));
    const twice = await change('engineer', id, ask(daysAfter(dueOn, 14)));
    expect(twice.statusCode, twice.body).toBe(422);
  });

  it('is not set before the submittal was sent back', async () => {
    const id = await sent();

    const response = await change('engineer', id, ask(daysAfter(dubaiDateOf(new Date()), 14)));

    expect(response.statusCode, response.body).toBe(422);
    expect((await dates('engineer', id)).actions).toEqual([]);
  });

  it('is asked by the submitter and answered by the reviewer, never the other way', async () => {
    const { id, dueOn } = await sentBack();
    const later = daysAfter(dueOn, 7);
    const refusals: readonly [Person, object, number][] = [
      ['engineer', give(later), 403],
      ['resident', ask(later), 403],
      ['developer', ask(later), 403],
      ['rival', ask(later), 404],
      ['mechanical', give(later), 404],
    ];

    for (const [who, body, status] of refusals) {
      const response = await change(who, id, body);
      expect(response.statusCode, `${who} ${response.body}`).toBe(status);
    }
    expect((await call('rival', 'GET', url(id))).statusCode).toBe(404);
    expect((await call('developer', 'GET', url(id))).statusCode).toBe(200);
    expect((await dates('developer', id)).actions).toEqual([]);
    expect((await dates('engineer', id)).changes).toEqual([]);
  });

  it('refuses a change made on dates that have changed since', async () => {
    const { id, dueOn } = await sentBack();
    const { version } = await dates('engineer', id);
    await changed('resident', id, give(daysAfter(dueOn, 7)));

    const stale = await change('engineer', id, ask(daysAfter(dueOn, 14)), version);
    const blind = await call('engineer', 'POST', url(id), { body: ask(daysAfter(dueOn, 14)) });

    expect(stale.statusCode, stale.body).toBe(409);
    expect(blind.statusCode, blind.body).toBe(428);
  });

  it('moves nothing while the project’s stage is closed to submittals', async () => {
    const { id } = await sentBack();
    const before = await dates('engineer', id);
    const first = before.resubmission.first ?? '';
    // A project's stage only moves forward through its own record, so the test sets it under the
    // triggers, as a restore would.
    const stageIs = async (stage: string) => {
      const client = await fixture.postgres.adminPool.connect();
      try {
        await client.query('set session_replication_role = replica');
        await client.query('update projects set stage = $1 where id = $2', [stage, IDS.projectA1]);
      } finally {
        await client.query('set session_replication_role = default');
        client.release();
      }
    };
    const { rows } = await run<{ stage: string }>('select stage from projects where id = $1', [
      IDS.projectA1,
    ]);

    await stageIs('design');
    try {
      const asked = await change(
        'engineer',
        id,
        {
          change: 'requestExtension',
          date: daysAfter(first, 7),
          reason: 'The shop is closed.',
        },
        before.version,
      );
      expect(asked.statusCode, asked.body).toBe(422);
      const set = await change(
        'resident',
        id,
        {
          change: 'setResubmitBy',
          date: daysAfter(first, 7),
          reason: 'The programme moved.',
        },
        before.version,
      );
      expect(set.statusCode, set.body).toBe(422);
      // Reading stays open.
      expect((await dates('engineer', id)).changes).toEqual([]);
    } finally {
      await stageIs(rows[0]?.stage ?? '');
    }
  });
});

describe('the history of dates in the database', () => {
  const insert = (asOrgId: string, byOrgId: string, id: string, kind: string) =>
    asCompany(asOrgId, (tx) =>
      tx.execute(
        sql.raw(`insert into submittal_date_events
           (tenant_id, project_id, revision_id, seq, kind, date_before, date_after, reason,
            by_user_id, by_org_id, owner_org_id)
         select tenant_id, project_id, id, 99, '${kind}', '2030-01-01', '2030-01-08', 'x',
                '${userOf('resident')}', '${byOrgId}', owner_org_id
           from submittal_revisions where submittal_id = '${id}'`),
      ),
    );

  it('is only added to, each side its own kinds, and unseen by another company', async () => {
    const { id, dueOn } = await sentBack();
    await changed('engineer', id, ask(daysAfter(dueOn, 7)));

    for (const statement of [
      'update submittal_date_events set date_after = date_after + 1',
      'delete from submittal_date_events',
    ]) {
      await expect(
        asCompany(IDS.consultant, (tx) => tx.execute(sql.raw(statement))),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
    }
    // Each side writes its own kinds, and nobody writes in another company's name.
    const refusals = [
      [IDS.contractor, IDS.contractor, 'extension_granted', '23514'],
      [IDS.consultant, IDS.consultant, 'extension_requested', '23514'],
      [IDS.consultant, IDS.contractor, 'extension_requested', '42501'],
    ] as const;
    for (const [as, name, kind, code] of refusals) {
      await expect(insert(as, name, id, kind), `${name} ${kind}`).rejects.toMatchObject({
        cause: { code },
      });
    }
    const count = async (orgId: string) =>
      (await asCompany(orgId, (tx) => tx.execute(sql`select 1 from submittal_date_events`))).rows
        .length;
    expect(await count(IDS.consultant)).toBeGreaterThan(0);
    const [rival] = (
      await run<{ id: string }>(`select id from organisations where legal_name_en like 'Rival%'`)
    ).rows;
    expect(await count(rival?.id ?? '')).toBe(0);
  });
});

describe('the date of a review', () => {
  const openStep = async (id: string) => {
    const found = (await read('resident', id)).reviewSteps.find((step) => step.status === 'open');
    if (found === undefined) throw new Error('No open step.');
    return found;
  };
  const redate = async (who: Person, id: string, dueOn: string, version?: number, why = reason) => {
    const step = await openStep(id);
    return call(who, 'POST', `${BASE}/workflow/steps/${step.stepId}/redate`, {
      body: { dueOn, reason: why },
      version: version ?? step.rowVersion,
    });
  };
  const inReview = async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await deliver();
    const first = (await dates('resident', id)).review.first;
    if (first === null) throw new Error('A review step has a date.');
    return { id, first };
  };

  it.each([
    ['the consultant’s design lead', 'lead'],
    ['the consultant’s supervising engineer', 'resident'],
  ] as const)(
    'is moved later by %s, and both sides see the first and the new',
    async (_who, who_) => {
      const { id, first } = await inReview();
      const later = daysAfter(first, 7);

      const response = await redate(who_, id, later);

      expect(response.statusCode, response.body).toBe(200);
      for (const who of ['engineer', 'resident'] as const) {
        expect((await dates(who, id)).review).toEqual({ first, current: later });
        expect((await read(who, id)).reviewDueOn).toBe(later);
      }
      expect((await dates('engineer', id)).changes).toMatchObject([
        { kind: 'review_due_set', dateBefore: first, dateAfter: later, reason },
      ]);
      const work = await call('resident', 'GET', '/api/v1/me/work-items?limit=100');
      expect(work.body).toContain(`${later}T19:59:59`);
    },
  );

  /** The step's timers as the database holds them: what the worker fires from. */
  const timers = async (stepId: string) =>
    (
      await run<{ kind: string; level: number; day: string }>(
        `select kind, level, to_char(fire_at at time zone 'Asia/Dubai', 'YYYY-MM-DD') as day
           from grt_workflow_timer where step_id = $1 and status = 'pending'
          order by fire_at, kind, level`,
        [stepId],
      )
    ).rows;

  it('moves the stored timers of the step, which the worker fires from', async () => {
    const { id, first } = await inReview();
    const { stepId } = await openStep(id);
    const before = await timers(stepId);
    const later = daysAfter(first, 14);

    expect((await redate('lead', id, later)).statusCode).toBe(200);

    const after = await timers(stepId);
    const named = (rows: typeof before) => rows.map(({ kind, level }) => `${kind} ${level}`).sort();
    expect(named(after)).toEqual(named(before));
    expect(before.length).toBeGreaterThan(0);
    for (const timer of after) {
      const old = before.find((row) => row.kind === timer.kind && row.level === timer.level);
      expect(timer.day > (old?.day ?? ''), `${timer.kind} ${timer.level}`).toBe(true);
    }
    expect(after.find((timer) => timer.kind === 'breach')?.day).toBe(later);
  });

  it('shows the last of two moves everywhere', async () => {
    const { id, first } = await inReview();
    const [second, third] = [daysAfter(first, 7), daysAfter(first, 14)];

    expect((await redate('lead', id, second)).statusCode).toBe(200);
    expect((await redate('resident', id, third)).statusCode).toBe(200);

    const seen = await dates('engineer', id);
    expect(seen.review).toEqual({ first, current: third });
    expect(seen.changes.map((entry) => [entry.dateBefore, entry.dateAfter])).toEqual([
      [first, second],
      [second, third],
    ]);
    expect((await read('engineer', id)).reviewDueOn).toBe(third);
  });

  it('is what the list of late reviews goes by, not the date first given', async () => {
    const { id, first } = await inReview();
    const lateIds = async () => {
      const response = await call('resident', 'GET', `${BASE}/submittals?filter[review]=late`);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<SubmittalListResponse>().data.map((item) => item.id);
    };
    expect(await lateIds()).not.toContain(id);
    // No request writes a date in the past, so the first date is put there as a restore would.
    const client = await fixture.postgres.adminPool.connect();
    try {
      await client.query('set session_replication_role = replica');
      await client.query(
        `update submittal_revisions set review_due_on = '2026-01-05' where submittal_id = $1`,
        [id],
      );
    } finally {
      await client.query('set session_replication_role = default');
      client.release();
    }
    expect(await lateIds()).toContain(id);

    expect((await redate('lead', id, daysAfter(first, 7))).statusCode).toBe(200);

    expect(await lateIds()).not.toContain(id);
  });

  it('is nobody else’s to move, and moves only to a later working day', async () => {
    const { id, first } = await inReview();
    const later = daysAfter(first, 7);

    // `mechanical` supervises another discipline: the role alone moves nothing.
    for (const who of ['controller', 'mechanical', 'engineer', 'developer'] as const) {
      const response = await redate(who, id, later);
      expect(response.statusCode, `${who} ${response.body}`).toBe(403);
    }
    expect((await redate('rival', id, later)).statusCode).toBe(404);
    expect((await redate('lead', id, first)).statusCode).toBe(422);
    expect((await redate('lead', id, saturdayAfter(first))).statusCode).toBe(400);
    expect((await redate('lead', id, later, 99)).statusCode).toBe(409);
    expect((await redate('lead', id, later, undefined, 'Agreed for AED 500.')).statusCode).toBe(
      422,
    );
    expect((await dates('engineer', id)).changes).toEqual([]);
  });
});

describe('who hears that a date moved', () => {
  it('is both companies, and nobody there who may not read the record', async () => {
    const { id, dueOn } = await sentBack();

    await changed('resident', id, give(daysAfter(dueOn, 7)));
    await deliver();

    const { rows } = await run<{ recipient_user_id: string }>(
      `select distinct recipient_user_id from notification
        where record_id = $1 and type_key = 'submittal.date_changed'`,
      [id],
    );
    const names = new Map([...users].map(([name, user]) => [user, name]));
    const told = rows.map((row) => names.get(row.recipient_user_id));
    expect(told).toContain('engineer');
    // Seated in the reviewing company, limited to another discipline than the record's.
    expect(told).not.toContain('mechanical');
    expect(told).toContain('lead');
    expect(told).not.toContain('rival');
  });

  it('is decided by the resolver itself, before the planner checks again', async () => {
    const { id } = await sentBack();
    const [changedType] = submittalDateNotifications(fixture.database, recordingLogger());
    if (changedType === undefined) throw new Error('No type for a changed date.');
    const envelope = {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      actor: { type: 'user', id: userOf('resident') },
    };
    const event = {
      envelope,
      payload: {
        submittal_id: id,
        kind: 'resubmit_by_set',
        date_after: '2030-01-08',
        acting_org_id: IDS.consultant,
      },
    } as unknown as ConsumedEvent;

    const recipients = await fixture.database.withTenant(IDS.tenantA, (tx) =>
      changedType.recipients({ tx, event }),
    );

    const names = new Map([...users].map(([name, user]) => [user, name]));
    const told = recipients.map((recipient) => names.get(recipient.userId));
    expect(told).toEqual(expect.arrayContaining(['engineer', 'lead', 'controller']));
    // The person who moved the date.
    expect(told).not.toContain('resident');
    // Seated in the reviewing company, limited to another discipline than the record's.
    expect(told).not.toContain('mechanical');
    expect(told).not.toContain('rival');
  });
});

describe('a date that passes', () => {
  const lateOn = async (day: string) => {
    const logger = recordingLogger();
    const summary = await overdueRun({
      logger,
      database: fixture.database,
      outbox: new Outbox(),
      clock: { now: () => new Date(`${day}T08:00:00+04:00`) },
      listDue: listOverdueAs(timerPool),
    })({ signal: new AbortController().signal, state: {} as never });
    expect(summary['failed'], logger.lines.join('\n')).toBe(0);
  };
  const listed = async (id: string, day: string) =>
    (await listOverdueAs(timerPool)(day, 500)).filter((late) => late.submittal_id === id);
  const notices = async (id: string) =>
    (
      await run<{ week: number }>(
        `select (o.payload->>'week')::int as week from outbox_event o
          where o.event_type = 'submittal.resubmit_overdue.v1' and o.payload->>'submittal_id' = $1
          order by 1`,
        [id],
      )
    ).rows.map((row) => row.week);

  it('is told once, then once a week, and changes no state and no outcome', async () => {
    const { id, dueOn } = await sentBack();
    await lateOn(dueOn);
    expect(await notices(id)).toEqual([]);

    await lateOn(daysAfter(dueOn, 1));
    await lateOn(daysAfter(dueOn, 1));
    await lateOn(daysAfter(dueOn, 6));
    expect(await notices(id)).toEqual([0]);
    // A week already told is not listed again; the next week is.
    expect(await listed(id, daysAfter(dueOn, 6))).toEqual([]);
    expect(await listed(id, daysAfter(dueOn, 8))).toHaveLength(1);

    await lateOn(daysAfter(dueOn, 8));
    await lateOn(daysAfter(dueOn, 400));
    expect((await notices(id)).slice(0, 2)).toEqual([0, 1]);
    expect((await read('engineer', id)).state).toBe('returned');

    await deliver();
    const { rows } = await run<{ recipient_user_id: string }>(
      `select distinct recipient_user_id from notification
        where record_id = $1 and type_key = 'submittal.resubmit_overdue'`,
      [id],
    );
    const names = new Map([...users].map(([name, user]) => [user, name]));
    const told = rows.map((row) => names.get(row.recipient_user_id));
    expect(told).toContain('engineer');
    expect(told).toContain('resident');
    expect(told).not.toContain('rival');
  });

  it('is not told of once the next revision is sent', async () => {
    const { id, dueOn } = await sentBack();
    await sendNextRevision(id);

    expect(await listed(id, daysAfter(dueOn, 3))).toEqual([]);
    await lateOn(daysAfter(dueOn, 3));

    expect(await notices(id)).toEqual([]);
  });

  it('gives a review that is late no answer', async () => {
    const id = await sent();
    await lateOn(daysAfter(dubaiDateOf(new Date()), 60));

    const record = await read('engineer', id);

    expect(record.outcome).toBeNull();
    expect(record.reviewSteps.some((step) => step.status === 'open')).toBe(true);
  });

  it('lets the job that looks read nothing but what it lists', async () => {
    await expect(timerPool.query('select reason from submittal_date_events')).rejects.toThrow(
      'permission denied',
    );
    await expect(timerPool.query('select ref from submittals')).rejects.toThrow(
      'permission denied',
    );
  });
});
