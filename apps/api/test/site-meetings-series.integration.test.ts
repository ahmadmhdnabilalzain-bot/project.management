import {
  meetingDetailSchema,
  type MeetingDetailResponse,
  meetingListSchema,
  meetingSeriesSchema,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  actAs,
  app,
  codeOf,
  createSeries,
  database,
  get,
  INVITED,
  newKey,
  ORG_A,
  OUTSIDER,
  P,
  post,
  postgres,
  principalOf,
  PROJECT_A1,
  run,
  startMeetingApp,
  stopMeetingApp,
  TENANT_A,
  tuesday,
} from './support/meeting-fixture.js';

// The dates a series generates after a meeting was moved, and ending a series.

beforeAll(startMeetingApp);
afterAll(stopMeetingApp);
beforeEach(() => {
  actAs(principalOf(ORG_A));
});

const dayBefore = (date: string, days = 1): string =>
  new Date(Date.parse(date) - days * 86_400_000).toISOString().slice(0, 10);

const meetingsOf = async (seriesId: string) =>
  meetingListSchema
    .parse((await get(`${P}/meetings?seriesId=${seriesId}`)).json())
    .items.sort((a, b) => a.sequenceNo - b.sequenceNo);

const detail = async (meetingId: string) =>
  meetingDetailSchema.parse((await get(`${P}/meetings/${meetingId}`)).json());

const move = (meeting: MeetingDetailResponse, date: string) =>
  run(meeting, 'reschedule', {
    date,
    time: '10:00',
    reason: 'Client is away',
    acknowledgeNonWorkingDay: true,
  });

async function hold(meeting: MeetingDetailResponse): Promise<MeetingDetailResponse> {
  let next = await run(meeting, 'agenda-items', { titleEn: 'Safety' });
  next = await run(next, 'issue-agenda');
  next = await run(next, 'open');
  return close(next);
}

async function close(meeting: MeetingDetailResponse): Promise<MeetingDetailResponse> {
  const entries = meeting.attendees.map((a) => ({ attendeeId: a.id, attendance: 'present' }));
  return run(await run(meeting, 'attendance', { entries }, 'PUT'), 'close');
}

const end = (
  meeting: { seriesId: string; seriesRowVersion: number },
  payload: object = { reason: 'The purpose is served' },
  key = newKey(),
) =>
  post(
    `${P}/meeting-series/${meeting.seriesId}/end`,
    payload,
    `"${meeting.seriesRowVersion}"`,
    key,
  );

const answer = (response: { statusCode: number; json: () => unknown }) => [
  response.statusCode,
  codeOf(response),
];

const scheduled = async (seriesId: string) =>
  (await meetingsOf(seriesId)).filter((m) => m.status !== 'cancelled' && m.status !== 'held');

describe('the slot of the rule survives a move', () => {
  it.each([
    ['closed', 'MVH', hold],
    [
      'cancelled',
      'MVC',
      (meeting: MeetingDetailResponse) => run(meeting, 'cancel', { reason: 'Rain' }),
    ],
  ])('does_not_double_a_meeting_moved_a_day_earlier_and_%s', async (_how, code, finish) => {
    const first = await createSeries(code, { firstDate: tuesday(2) });
    const moved = await move(first, dayBefore(tuesday(2)));
    await finish(moved);
    expect((await meetingsOf(first.seriesId)).map((m) => m.date)).toEqual([
      dayBefore(tuesday(2)),
      tuesday(3),
    ]);
  });

  it('goes_on_after_the_date_of_a_meeting_moved_past_the_next_slot', async () => {
    const first = await createSeries('MVL');
    const later = dayBefore(tuesday(2), -1);
    await run(await move(first, later), 'cancel', { reason: 'Rain' });
    expect((await meetingsOf(first.seriesId)).map((m) => m.date)).toEqual([later, tuesday(3)]);
  });

  it('keeps_the_slot_through_the_application_role_and_the_owner', async () => {
    const meeting = await createSeries('SLT');
    const change = `update meetings set slot_date = slot_date + 1 where id = $1`;
    await expect(postgres.adminPool.query(change, [meeting.id])).rejects.toMatchObject({
      constraint: 'meetings_slot_date_frozen',
    });
    await expect(
      database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: ORG_A }, (tx) =>
        tx.execute(sql`update meetings set slot_date = slot_date + 1 where id = ${meeting.id}`),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('ending a series', () => {
  it('cancels_the_open_meeting_keeps_the_reason_and_generates_nothing', async () => {
    const meeting = await createSeries('END');
    const response = await end(meeting);
    expect(response.statusCode, response.body).toBe(200);
    const ended = meetingSeriesSchema.parse(response.json());
    expect(ended).toEqual({
      id: meeting.seriesId,
      status: 'ended',
      rowVersion: meeting.seriesRowVersion + 1,
      cancelledMeetingIds: [meeting.id],
    });
    expect(response.headers.etag).toBe(`"${ended.rowVersion}"`);
    const after = await detail(meeting.id);
    expect(after).toMatchObject({
      status: 'cancelled',
      cancelReason: 'The purpose is served',
      seriesStatus: 'ended',
    });
    expect(await meetingsOf(meeting.seriesId)).toHaveLength(1);
    const stored = await postgres.adminPool.query(
      'select end_reason from meeting_series where id = $1',
      [meeting.seriesId],
    );
    expect(stored.rows).toEqual([{ end_reason: 'The purpose is served' }]);
    const audit = await postgres.adminPool.query<{ action: string }>(
      'select action from audit_event where record_id in ($1, $2)',
      [meeting.seriesId, meeting.id],
    );
    expect(audit.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['meeting_series.ended', 'meeting.cancelled']),
    );
  });

  it('cancels_a_meeting_whose_agenda_is_already_with_the_invited', async () => {
    let meeting = await createSeries('AGI');
    meeting = await run(meeting, 'agenda-items', { titleEn: 'Safety' });
    meeting = await run(meeting, 'issue-agenda');
    const response = await end(meeting);
    expect(response.statusCode, response.body).toBe(200);
    expect(meetingSeriesSchema.parse(response.json()).cancelledMeetingIds).toEqual([meeting.id]);
    expect((await meetingsOf(meeting.seriesId)).map((m) => m.status)).toEqual(['cancelled']);
  });

  it('lets_a_meeting_in_progress_close_and_makes_no_next_one', async () => {
    let meeting = await createSeries('INP');
    meeting = await run(meeting, 'agenda-items', { titleEn: 'Safety' });
    meeting = await run(await run(meeting, 'issue-agenda'), 'open');
    const response = await end(meeting);
    expect(response.statusCode, response.body).toBe(200);
    expect(meetingSeriesSchema.parse(response.json()).cancelledMeetingIds).toEqual([]);
    await close(meeting);
    expect((await meetingsOf(meeting.seriesId)).map((m) => m.status)).toEqual(['held']);
  });

  it('answers_a_repeat_with_the_same_key_and_refuses_a_second_end', async () => {
    const meeting = await createSeries('TWC');
    const key = newKey();
    const first = await end(meeting, { reason: 'Done' }, key);
    const replay = await end(meeting, { reason: 'Done' }, key);
    expect([replay.statusCode, replay.headers['idempotent-replayed'], replay.json()]).toEqual([
      200,
      'true',
      first.json(),
    ]);
    expect(answer(await end(meeting, { reason: 'Done' }))).toEqual([422, 'MEETING_STATE_INVALID']);
  });

  it('wants_a_reason_a_version_that_is_current_and_no_money', async () => {
    const meeting = await createSeries('VAL');
    expect(answer(await end(meeting, {}))).toEqual([400, 'VALIDATION_FAILED']);
    expect(answer(await end(meeting, { reason: 'Saves AED 5000' }))).toEqual([
      422,
      'MONEY_IN_TEXT',
    ]);
    const stale = { ...meeting, seriesRowVersion: 99 };
    expect(answer(await end(stale))).toEqual([409, 'STALE_VERSION']);
    const bare = await app.inject({
      method: 'POST',
      url: `${P}/meeting-series/${meeting.seriesId}/end`,
      payload: { reason: 'x' },
      headers: { 'idempotency-key': newKey() },
    });
    expect(bare.statusCode).toBe(428);
  });

  it('answers_every_other_company_as_if_there_were_no_series', async () => {
    const meeting = await createSeries('OTH');
    for (const other of [INVITED, OUTSIDER]) {
      actAs(principalOf(other, 'project_manager'));
      expect(answer(await end(meeting))).toEqual([404, 'NOT_FOUND']);
    }
    actAs(principalOf(ORG_A));
    const unknown = { ...meeting, seriesId: meeting.id };
    expect(answer(await end(unknown))).toEqual([404, 'NOT_FOUND']);
    expect((await detail(meeting.id)).status).toBe('scheduled');
  });

  it('refuses_a_suspended_chair', async () => {
    const meeting = await createSeries('SPD');
    const seat = (status: string) =>
      postgres.adminPool.query('update participants set status = $1 where organisation_id = $2', [
        status,
        ORG_A,
      ]);
    await seat('suspended');
    try {
      expect(answer(await end(meeting))).toEqual([403, 'FORBIDDEN']);
    } finally {
      await seat('active');
    }
  });

  /** Holds the series row, lines both requests up behind it, then lets them go. */
  async function atOnce(seriesId: string, requests: (() => ReturnType<typeof post>)[]) {
    const holder = await postgres.adminPool.connect();
    const waiting = async (count: number) => {
      for (let tries = 0; tries < 200; tries += 1) {
        const { rows } = await postgres.adminPool.query<{ n: number }>(
          `select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock'`,
        );
        if ((rows[0]?.n ?? 0) >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`fewer than ${count} requests wait for a lock`);
    };
    const sent: ReturnType<typeof post>[] = [];
    try {
      await holder.query('begin');
      await holder.query('select 1 from meeting_series where id = $1 for update', [seriesId]);
      for (const [index, send] of requests.entries()) {
        sent.push(Promise.resolve(send()));
        await waiting(index + 1);
      }
    } finally {
      await holder.query('commit');
      holder.release();
    }
    return Promise.all(sent);
  }

  it.each([
    ['the_cancel_first', 'RC1', false],
    ['the_end_first', 'RC2', true],
  ])(
    'leaves_nothing_open_when_the_next_one_is_being_generated_with_%s',
    async (_order, code, endFirst) => {
      const meeting = await createSeries(code);
      const cancel = () =>
        post(`${P}/meetings/${meeting.id}/cancel`, { reason: 'Rain' }, `"${meeting.rowVersion}"`);
      const ending = () => end(meeting);
      const requests = endFirst ? [ending, cancel] : [cancel, ending];
      const answers = await atOnce(meeting.seriesId, requests);
      expect(answers.map((response) => response.statusCode)).toEqual(
        // A cancel that comes second finds the meeting cancelled already.
        endFirst ? [200, 422] : [200, 200],
      );
      expect(await scheduled(meeting.seriesId)).toEqual([]);
      expect(await meetingsOf(meeting.seriesId)).toHaveLength(endFirst ? 1 : 2);
    },
  );
});
