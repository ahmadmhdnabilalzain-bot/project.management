/** The weekly plan through real sessions (design programme.md §6, U-54 check 1). */
import { randomUUID } from 'node:crypto';
import type { Commitment, WeeklyPlan } from '@pm/contracts';
import { fromEpochDay, toEpochDay } from '@pm/progress';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { weekOf } from '../src/modules/programme/weekly-plan.rules.js';
import {
  activity,
  BASE,
  people,
  read,
  run,
  send,
  signedIn,
  startProgrammeApp,
  stopProgrammeApp,
} from './support/programme-app.js';

const PLAN = `${BASE}/weekly-plan`;
const COMMITMENTS = `${BASE}/commitments`;
const ACTIVITIES = [randomUUID(), randomUUID(), randomUUID()] as const;
const FINISHED = randomUUID();

const TODAY = dubaiDateOf(new Date());
const THIS_WEEK = weekOf(TODAY, TODAY).weekStart;
const shifted = (days: number) => fromEpochDay(toEpochDay(THIS_WEEK) + days);
const NEXT_WEEK = shifted(7);
const LAST_WEEK = shifted(-7);

type Party = Parameters<typeof signedIn>[0];
const company = () => people.main.organisationId;

const plan = async (party: Party, week?: string) => {
  const url = week === undefined ? PLAN : `${PLAN}?week=${week}`;
  const response = await (await signedIn(party)).request('GET', url);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<WeeklyPlan>();
};

const commit = async (
  party: Party,
  activityId: string,
  week = THIS_WEEK,
  overrides: Record<string, unknown> = {},
) =>
  send(await signedIn(party), COMMITMENTS, {
    week,
    activityId,
    companyOrgId: company(),
    ...overrides,
  });

const committed = async (activityId: string, week = THIS_WEEK) => {
  const response = await commit('main', activityId, week);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Commitment>();
};

const answer = async (party: Party, id: string, body: Record<string, unknown>) =>
  send(await signedIn(party), `${COMMITMENTS}/${id}/result`, body);

const remove = async (party: Party, id: string) =>
  (await signedIn(party)).csrf('DELETE', `${COMMITMENTS}/${id}`);

const codeOf = (response: Awaited<ReturnType<typeof send>>) =>
  response.json<{ code: string }>().code;

beforeAll(startProgrammeApp);
beforeAll(async () => {
  const main = await signedIn('main');
  expect((await send(main, BASE, { projectStart: LAST_WEEK })).statusCode).toBe(201);
  const { rowVersion, calendars } = await read(main);
  const calendarId = calendars[0]?.id ?? '';
  const change = await send(
    main,
    `${BASE}/changes`,
    {
      settings: { projectStart: LAST_WEEK, dataDate: THIS_WEEK, mustFinishBy: null },
      upsertActivities: [
        ...ACTIVITIES.map((id, i) => activity(id, `A${String(i + 1)}0`, calendarId)),
        activity(FINISHED, 'A90', calendarId, {
          actualStart: LAST_WEEK,
          actualFinish: LAST_WEEK,
        }),
      ],
    },
    { ifMatch: rowVersion },
  );
  expect(change.statusCode, change.body).toBe(200);
});
afterAll(stopProgrammeApp);

describe('the weekly plan', () => {
  it('scores_what_was_kept_over_what_was_committed', async () => {
    const [first, second, third] = [
      await committed(ACTIVITIES[0]),
      await committed(ACTIVITIES[1]),
      await committed(ACTIVITIES[2]),
    ];
    expect((await answer('main', first.id, { isDone: true })).statusCode).toBe(200);
    expect(
      (await answer('main', second.id, { isDone: false, reason: 'No steel on site' })).statusCode,
    ).toBe(200);

    const result = await plan('developer', shifted(3));

    expect(result).toMatchObject({
      weekStart: THIS_WEEK,
      total: { committed: 3, done: 1, percent: 33 },
      companies: [{ orgId: company(), committed: 3, done: 1, percent: 33 }],
    });
    expect(result.commitments.map((c) => [c.code, c.isDone, c.reason])).toEqual([
      ['A10', true, null],
      ['A20', false, 'No steel on site'],
      [third.code, null, null],
    ]);
  });

  it('is_this_week_when_none_is_asked_for_and_offers_the_companies_that_do_the_work', async () => {
    const result = await plan('consultant');

    expect(result.weekStart).toBe(THIS_WEEK);
    expect(result.contractors.map((c) => c.orgId)).toContain(company());
    expect(result.contractors.map((c) => c.orgId)).not.toContain(people.consultant.organisationId);
  });

  it('refuses_a_second_commitment_of_one_company_to_one_activity_in_one_week', async () => {
    const response = await commit('main', ACTIVITIES[0]);

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('PROGRAMME_ALREADY_COMMITTED');
  });

  it('refuses_a_week_that_is_over', async () => {
    const response = await commit('main', ACTIVITIES[0], LAST_WEEK);

    expect(codeOf(response)).toBe('PROGRAMME_WEEK_CLOSED');
  });

  it('records_nothing_before_the_week_starts_and_lets_that_commitment_go', async () => {
    const early = await committed(ACTIVITIES[0], NEXT_WEEK);

    const result = await answer('main', early.id, { isDone: true });
    const removed = await remove('main', early.id);

    expect(codeOf(result)).toBe('PROGRAMME_WEEK_NOT_STARTED');
    expect(removed.statusCode, removed.body).toBe(200);
    expect((await plan('main', NEXT_WEEK)).commitments).toEqual([]);
  });

  it('keeps_what_was_answered', async () => {
    const [kept] = (await plan('main')).commitments;

    const response = await remove('main', kept?.id ?? '');

    expect(codeOf(response)).toBe('PROGRAMME_COMMITMENT_ANSWERED');
  });

  it('keeps_an_unanswered_commitment_of_a_week_that_is_over', async () => {
    const old = await committed(ACTIVITIES[1], NEXT_WEEK);
    await run('update programme_commitment set week_start = $1 where id = $2', [LAST_WEEK, old.id]);

    const response = await remove('main', old.id);

    expect(codeOf(response)).toBe('PROGRAMME_WEEK_CLOSED');
  });

  it.each([
    ['an_activity_that_is_done', () => ({ activityId: FINISHED })],
    ['an_activity_that_is_not_there', () => ({ activityId: randomUUID() })],
    [
      'a_company_that_does_no_site_work',
      () => ({ companyOrgId: people.consultant.organisationId }),
    ],
  ])('refuses_%s', async (_, overrides) => {
    const response = await commit('main', ACTIVITIES[2], NEXT_WEEK, overrides());

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('REFERENCE_INVALID');
  });

  it.each([[{ isDone: false }], [{ isDone: true, reason: 'Done anyway' }]])(
    'takes_a_reason_only_for_what_was_not_done_%j',
    async (body) => {
      const [first] = (await plan('main')).commitments;

      const response = await answer('main', first?.id ?? '', body);

      expect(response.statusCode, response.body).toBe(400);
    },
  );

  it('takes_no_amount_in_a_reason_or_a_note', async () => {
    const [first] = (await plan('main')).commitments;

    const reason = await answer('main', first?.id ?? '', {
      isDone: false,
      reason: 'Waiting for AED 5,000',
    });
    const note = await commit('main', ACTIVITIES[2], NEXT_WEEK, { note: 'Crane at AED 900' });

    expect([codeOf(reason), codeOf(note)]).toEqual(['MONEY_IN_TEXT', 'MONEY_IN_TEXT']);
  });

  it('lets_the_consultant_and_the_developer_read_and_not_write', async () => {
    const [first] = (await plan('main')).commitments;
    for (const party of ['consultant', 'developer'] as const) {
      const responses = [
        await commit(party, ACTIVITIES[0], NEXT_WEEK),
        await answer(party, first?.id ?? '', { isDone: true }),
        await remove(party, first?.id ?? ''),
      ];

      for (const response of responses) {
        expect([403, 404], response.body).toContain(response.statusCode);
      }
    }
    expect((await plan('main')).total).toMatchObject({ committed: 3, done: 1 });
  });

  it.each(['secondMain', 'otherContractor', 'outsider'] as const)(
    'is_not_there_for_the_%s',
    async (party) => {
      const [first] = (await plan('main')).commitments;
      const responses = [
        await (await signedIn(party)).request('GET', PLAN),
        await commit(party, ACTIVITIES[0], NEXT_WEEK),
        await answer(party, first?.id ?? '', { isDone: true }),
        await remove(party, first?.id ?? ''),
      ];

      for (const response of responses) {
        expect(response.statusCode, response.body).toBe(404);
        expect(response.body).not.toContain('steel');
      }
    },
  );
});
