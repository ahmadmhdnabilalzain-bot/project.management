/** The look-ahead through real sessions, with site blockers (design programme.md §6, U-54). */
import { randomUUID } from 'node:crypto';
import type { LookAhead } from '@pm/contracts';
import { fromEpochDay, toEpochDay } from '@pm/progress';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  activity,
  BASE,
  NODE,
  people,
  PROJECT,
  read,
  run,
  send,
  signedIn,
  startProgrammeApp,
  stopProgrammeApp,
  TENANT,
} from './support/programme-app.js';

const LOOK_AHEAD = `${BASE}/look-ahead`;
const FIRST = randomUUID();
const SECOND = randomUUID();
const LATER = randomUUID();

/** The Monday after today: the window starts today at the earliest, so no date here is fixed. */
const TODAY = dubaiDateOf(new Date());
const plus = (days: number, from: string) => fromEpochDay(toEpochDay(from) + days);
const MONDAY = plus(7 - ((toEpochDay(TODAY) + 3) % 7), TODAY);

const blocker = (ref: string, { discipline = null as string | null, status = 'open' } = {}) =>
  run(
    `insert into blockers
       (tenant_id, project_id, ref, owner_org_id, blocked_org_id, blocking_org_id,
        reason_category, cause_class, title_en, wbs_node_id, discipline, impact_level,
        needed_by, status, source_kind, created_by, updated_by)
     values ($1, $2, $3, $4, $4, $5, 'third_party', 'unknown', $3 || ' title', $6, $7, 'stopped',
             $10, $8, 'manual', $9, $9)`,
    [
      TENANT,
      PROJECT,
      ref,
      people.main.organisationId,
      people.developer.organisationId,
      NODE,
      discipline,
      status,
      people.main.userId,
      plus(4, MONDAY),
    ],
  );

const of = async (party: Parameters<typeof signedIn>[0], query = '') => {
  const response = await (await signedIn(party)).request('GET', `${LOOK_AHEAD}${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<LookAhead>();
};

beforeAll(startProgrammeApp);
beforeAll(async () => {
  const main = await signedIn('main');
  expect((await send(main, BASE, { projectStart: MONDAY })).statusCode).toBe(201);
  const { rowVersion, calendars } = await read(main);
  const calendarId = calendars[0]?.id ?? '';
  const change = await send(
    main,
    `${BASE}/changes`,
    {
      settings: { projectStart: MONDAY, dataDate: MONDAY, mustFinishBy: null },
      upsertActivities: [
        activity(FIRST, 'A10', calendarId, { durationDays: 5 }),
        activity(SECOND, 'A20', calendarId, { durationDays: 2 }),
        activity(LATER, 'A30', calendarId, { durationDays: 60 }),
      ],
      upsertLinks: [
        { predecessorId: FIRST, successorId: SECOND, type: 'FS', lagDays: 0 },
        { predecessorId: SECOND, successorId: LATER, type: 'FS', lagDays: 30 },
      ],
    },
    { ifMatch: rowVersion },
  );
  expect(change.statusCode, change.body).toBe(200);
  await blocker('BLK-1');
  await blocker('BLK-2', { status: 'resolved' });
  await blocker('BLK-3', { discipline: 'MEC' });
  await blocker('BLK-4');
  await run(`update blockers set deleted_at = now() where ref = 'BLK-4'`, []);
});
afterAll(stopProgrammeApp);

describe('the look-ahead of the programme', () => {
  it('lists_the_window_with_what_holds_each_activity', async () => {
    const result = await of('main', '?weeks=2');

    expect(result).toMatchObject({ from: MONDAY, to: plus(13, MONDAY) });
    expect(result.activities.map((a) => a.code)).toEqual(['A10', 'A20']);
    expect(result.activities[1]?.waitingOn).toMatchObject([{ code: 'A10', type: 'FS' }]);
    expect(result.activities[0]?.blockers.map((b) => b.ref)).toEqual(['BLK-1', 'BLK-3']);
  });

  it('starts_today_when_the_data_date_is_older_and_on_the_data_date_when_later', async () => {
    const dated = (dataDate: string) => run(`update programme set data_date = $1`, [dataDate]);
    try {
      await dated('2020-01-06');
      expect((await of('main')).from).toBe(TODAY);
      await dated(plus(70, MONDAY));
      expect((await of('main')).from).toBe(plus(70, MONDAY));
    } finally {
      await dated(MONDAY);
    }
  });

  it('takes_four_weeks_when_none_is_asked_for', async () => {
    expect((await of('developer')).to).toBe(plus(27, MONDAY));
  });

  it('refuses_a_window_of_another_length', async () => {
    const response = await (await signedIn('main')).request('GET', `${LOOK_AHEAD}?weeks=3`);

    expect(response.statusCode, response.body).toBe(400);
  });

  it('leaves_out_a_blocker_the_reader_may_not_see', async () => {
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines":["ELE"]}'
        where project_member_id in (select id from project_members where participant_id = $1)`,
      [people.consultant.participantId],
    );

    const consultant = await signedIn('consultant');

    // Limited to a discipline, this reader is not given the register at all.
    const register = await consultant.request('GET', `/api/v1/projects/${PROJECT}/blockers`);
    const result = await of('consultant');

    expect(register.statusCode, register.body).toBe(404);
    expect(result.activities.map((a) => a.code)).toEqual(['A10', 'A20']);
    expect(result.activities[0]?.blockers).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('BLK-');
  });

  it.each(['secondMain', 'otherContractor', 'outsider'] as const)(
    'is_not_shown_to_the_%s',
    async (party) => {
      const response = await (await signedIn(party)).request('GET', LOOK_AHEAD);

      expect(response.statusCode, response.body).toBe(404);
      expect(response.body).not.toContain('BLK-');
    },
  );
});
