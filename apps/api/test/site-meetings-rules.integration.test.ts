import { randomUUID } from 'node:crypto';
import { meetingDetailSchema, meetingListSchema, myMeetingsSchema } from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  actAs,
  app,
  codeOf,
  createSeries,
  get,
  INVITED,
  listed,
  ORG_A,
  OUTSIDER,
  P,
  post,
  postgres,
  principalOf,
  request,
  RECORD_ONLY,
  run,
  series,
  startMeetingApp,
  stopMeetingApp,
  tuesday,
  USERS,
} from './support/meeting-fixture.js';

// Slice M06-2a: who may read and write as their participation changes, the refusals of each
// step, and paging.

beforeAll(startMeetingApp);
afterAll(stopMeetingApp);
beforeEach(() => {
  actAs(principalOf(ORG_A));
});

const seat = (organisationId: string, set: string) =>
  postgres.adminPool.query(`update participants set ${set} where organisation_id = $1`, [
    organisationId,
  ]);

/** Runs `work` while the company's participation is changed, and puts it back. */
async function whileSeat<T>(organisationId: string, set: string, work: () => Promise<T>) {
  await seat(organisationId, set);
  try {
    return await work();
  } finally {
    await seat(
      organisationId,
      organisationId === RECORD_ONLY
        ? `status = 'active', access_mode = 'record_only'`
        : `status = 'active', access_mode = 'user', party_type = '${organisationId === INVITED ? 'lead_consultant' : 'main_contractor'}'`,
    );
  }
}

const answer = (response: { statusCode: number; json: () => unknown }) => [
  response.statusCode,
  codeOf(response),
];
const command = (id: string, step: string, version: number, payload: object = {}) =>
  post(`${P}/meetings/${id}/${step}`, payload, `"${version}"`);
const putAttendance = (id: string, version: number, payload: object) =>
  request('PUT', `${P}/meetings/${id}/attendance`, payload, `"${version}"`);
const nextOf = async (seriesId: string) => {
  const items = meetingListSchema.parse(
    (await get(`${P}/meetings?seriesId=${seriesId}`)).json(),
  ).items;
  const next = items.find((item) => item.status === 'scheduled');
  return meetingDetailSchema.parse((await get(`${P}/meetings/${next?.id}`)).json());
};
/** Cancels the meeting, which makes the next one of its series. */
const following = async (meeting: { id: string; seriesId: string; rowVersion: number }) => {
  const response = await command(meeting.id, 'cancel', meeting.rowVersion, { reason: 'x' });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return nextOf(meeting.seriesId);
};

/** A company sees the meeting on each of the three ways in. */
async function opens(meetingId: string, date: string): Promise<void> {
  actAs(principalOf(INVITED));
  const one = await get(`${P}/meetings/${meetingId}`);
  expect(one.statusCode, one.body).toBe(200);
  expect((await get(`${P}/meetings/${meetingId}/invitation.ics`)).statusCode).toBe(200);
  const mine = await get(`/api/v1/me/meetings?from=${date}&to=${date}`);
  expect(myMeetingsSchema.parse(mine.json()).items.map((item) => item.meetingId)).toContain(
    meetingId,
  );
}

const named = { invitees: [{ organisationId: INVITED, userId: USERS[INVITED] }] };

describe('a company that changes during a series', () => {
  it.each([
    ['gets_its_login_later', 'LOG', `party_type = 'testing_lab', access_mode = 'record_only'`],
    ['was_removed_and_added_again', 'RAD', `status = 'removed'`],
  ])('opens_the_next_meeting_when_it_%s', async (_what, code, before) => {
    // Generated while the company could not be granted: it gets the series once it can.
    const first = await createSeries(code, named);
    let missed = first;
    await whileSeat(INVITED, before, async () => {
      missed = await following(first);
    });
    const next = await following(missed);
    await opens(next.id, next.date);
  });

  it('is_granted_at_agenda_issue_when_it_got_its_login_since', async () => {
    let meeting = await createSeries('ISS');
    await whileSeat(
      INVITED,
      `party_type = 'testing_lab', access_mode = 'record_only'`,
      async () => {
        meeting = await createSeries('ISL', { invitees: [{ organisationId: INVITED }] });
      },
    );
    meeting = await run(meeting, 'agenda-items', { titleEn: 'One' });
    meeting = await run(meeting, 'issue-agenda');
    actAs(principalOf(INVITED));
    expect((await get(`${P}/meetings/${meeting.id}`)).statusCode).toBe(200);
  });

  it('reads_the_issued_agenda_while_suspended_and_writes_nothing', async () => {
    let meeting = await createSeries('SUS', named);
    meeting = await run(meeting, 'agenda-items', { titleEn: 'Access roads' });
    await whileSeat(INVITED, `status = 'suspended'`, async () => {
      actAs(principalOf(ORG_A));
      meeting = await run(meeting, 'issue-agenda');
      actAs(principalOf(INVITED));
      const seen = meetingDetailSchema.parse((await get(`${P}/meetings/${meeting.id}`)).json());
      expect(seen.agenda.map((item) => item.titleEn)).toEqual(['Access roads']);
      expect(answer(await post(`${P}/meeting-series`, series('SUW')))).toEqual([403, 'FORBIDDEN']);
    });
  });

  it('refuses_a_suspended_chair_every_write', async () => {
    const meeting = await createSeries('SCH');
    await whileSeat(ORG_A, `status = 'suspended'`, async () => {
      for (const response of [
        await command(meeting.id, 'cancel', meeting.rowVersion, { reason: 'x' }),
        await command(meeting.id, 'issue-agenda', meeting.rowVersion),
        await post(`${P}/meeting-series`, series('SCI')),
      ]) {
        expect(answer(response)).toEqual([403, 'FORBIDDEN']);
      }
      expect((await get(`${P}/meetings/${meeting.id}`)).statusCode).toBe(200);
    });
  });

  it('answers_a_removed_company_like_a_project_that_does_not_exist', async () => {
    const meeting = await createSeries('REM');
    await whileSeat(INVITED, `status = 'removed'`, async () => {
      actAs(principalOf(INVITED));
      expect(answer(await get(`${P}/meetings`))).toEqual([404, 'NOT_FOUND']);
      expect(answer(await get(`${P}/meetings/${meeting.id}`))).toEqual([404, 'NOT_FOUND']);
    });
  });

  it('is_not_invited_again_once_it_or_the_person_has_left', async () => {
    const userId = USERS[INVITED];
    const meeting = await createSeries('LFT', {
      invitees: [{ organisationId: INVITED, userId }, { organisationId: RECORD_ONLY }],
    });
    const membership = (status: string) =>
      postgres.adminPool.query(
        'update memberships set status = $1 where user_id = $2 and organisation_id = $3',
        [status, userId, INVITED],
      );
    await membership('inactive');
    try {
      const withoutPerson = await following(meeting);
      expect(withoutPerson.attendees.map((a) => a.organisationId)).toEqual([RECORD_ONLY]);
      await whileSeat(RECORD_ONLY, `status = 'removed'`, async () => {
        expect((await following(withoutPerson)).attendees).toEqual([]);
      });
    } finally {
      await membership('active');
    }
  });
});

describe('a step that is refused', () => {
  it('names_an_unknown_company_and_a_past_day', async () => {
    const stranger = { invitees: [{ organisationId: '99999999-9999-4999-8999-999999999999' }] };
    for (const body of [series('UNK', stranger), series('OLD', { firstDate: '2020-01-07' })]) {
      expect(answer(await post(`${P}/meeting-series`, body))).toEqual([400, 'VALIDATION_FAILED']);
    }
    const meeting = await createSeries('PST');
    const past = { date: '2020-01-07', time: '10:00', reason: 'x' };
    expect(answer(await command(meeting.id, 'reschedule', meeting.rowVersion, past))).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
  });

  it('issues_no_empty_agenda_and_cancels_nothing_that_has_started', async () => {
    let meeting = await createSeries('EMP');
    expect(answer(await command(meeting.id, 'issue-agenda', meeting.rowVersion))).toEqual([
      422,
      'MEETING_STATE_INVALID',
    ]);
    meeting = await run(meeting, 'agenda-items', { titleEn: 'One' });
    meeting = await run(meeting, 'issue-agenda');
    meeting = await run(meeting, 'open');
    const cancel = () => command(meeting.id, 'cancel', meeting.rowVersion, { reason: 'x' });
    expect(answer(await cancel())).toEqual([422, 'MEETING_STATE_INVALID']);
    const entries = meeting.attendees.map((a) => ({ attendeeId: a.id, attendance: 'absent' }));
    meeting = await run(meeting, 'attendance', { entries }, 'PUT');
    meeting = await run(meeting, 'close');
    expect(answer(await cancel())).toEqual([422, 'MEETING_STATE_INVALID']);
  });

  it('records_attendance_only_for_the_attendees_of_that_meeting', async () => {
    const other = await createSeries('OTH');
    let meeting = await createSeries('OWN');
    meeting = await run(meeting, 'agenda-items', { titleEn: 'One' });
    meeting = await run(meeting, 'issue-agenda');
    meeting = await run(meeting, 'open');
    const entries = [{ attendeeId: other.attendees[0]?.id, attendance: 'present' }];
    const response = await putAttendance(meeting.id, meeting.rowVersion, { entries });
    expect(answer(response)).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('keeps_one_meeting_a_day_in_a_series', async () => {
    let meeting = await createSeries('DAY');
    meeting = await run(meeting, 'agenda-items', { titleEn: 'One' });
    meeting = await run(meeting, 'issue-agenda');
    meeting = await run(meeting, 'open');
    const entries = meeting.attendees.map((a) => ({ attendeeId: a.id, attendance: 'present' }));
    meeting = await run(meeting, 'attendance', { entries }, 'PUT');
    meeting = await run(meeting, 'close');
    const next = await nextOf(meeting.seriesId);
    const onto = { date: meeting.date, time: '15:00', reason: 'x' };
    expect(answer(await command(next.id, 'reschedule', next.rowVersion, onto))).toEqual([
      409,
      'CONFLICT',
    ]);
  });

  it('lets_one_of_several_identical_requests_start_the_series', async () => {
    const made = await Promise.all(
      Array.from({ length: 4 }, () => post(`${P}/meeting-series`, series('RACE'))),
    );
    expect(made.map((response) => response.statusCode).sort()).toEqual([201, 409, 409, 409]);
  });
});

describe('paging', () => {
  beforeAll(async () => {
    actAs(principalOf(ORG_A));
    for (const code of ['PG1', 'PG2', 'PG3']) await createSeries(code, named);
  });

  /** Every page of a list, followed by its cursor. */
  async function walk(url: string): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const after: string = cursor === null ? '' : `&cursor=${cursor}`;
      const body = (await get(`${url}&limit=2${after}`)).json<{
        items: { id?: string; meetingId?: string }[];
        nextCursor: string | null;
      }>();
      expect(body.items.length).toBeLessThanOrEqual(2);
      ids.push(...body.items.map((item) => item.id ?? item.meetingId ?? ''));
      cursor = body.nextCursor;
    } while (cursor !== null);
    return ids;
  }

  it('walks_the_project_list_once_over_each_meeting', async () => {
    const ids = await walk(`${P}/meetings?from=2000-01-01`);
    expect(ids.length).toBe((await listed()).length);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('walks_my_meetings_once_over_each_meeting', async () => {
    actAs(principalOf(INVITED));
    const url = `/api/v1/me/meetings?from=${tuesday(1)}&to=${tuesday(3)}`;
    const all = myMeetingsSchema.parse((await get(url)).json()).items;
    expect(await walk(url)).toEqual(all.map((item) => item.meetingId));
    expect(all.length).toBeGreaterThan(2);
  });

  it('refuses_a_cursor_it_did_not_give_and_a_page_above_the_limit', async () => {
    for (const query of ['cursor=nonsense', 'limit=201']) {
      expect((await get(`${P}/meetings?${query}`)).statusCode).toBe(400);
    }
    actAs(principalOf(OUTSIDER));
    expect(meetingListSchema.parse((await get(`${P}/meetings`)).json()).items).toEqual([]);
  });
});

describe('a repeated request', () => {
  const key = () => `"${randomUUID()}"`;
  const colleague = () => ({ ...principalOf(OUTSIDER), userId: USERS[INVITED] ?? '' });

  it('gets_the_stored_answer_and_does_nothing_twice', async () => {
    const used = key();
    const send = () => post(`${P}/meeting-series`, series('IDM'), undefined, used);
    const [first, second] = [await send(), await send()];
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(second.json()).toEqual(first.json());
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.headers.etag).toBe(first.headers.etag);
    const made = meetingDetailSchema.parse(first.json());
    const stored = await get(`${P}/meetings?seriesId=${made.seriesId}`);
    expect(meetingListSchema.parse(stored.json()).items).toHaveLength(1);
  });

  it('repeats_a_command_although_its_version_is_old_by_then', async () => {
    let meeting = await createSeries('IDC');
    meeting = await run(meeting, 'agenda-items', { titleEn: 'One' });
    const used = key();
    const issue = () =>
      post(`${P}/meetings/${meeting.id}/issue-agenda`, {}, `"${meeting.rowVersion}"`, used);
    const [first, second] = [await issue(), await issue()];
    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(second.json()).toEqual(first.json());
  });

  it('is_never_answered_to_another_company_and_needs_its_key', async () => {
    const used = key();
    actAs(principalOf(INVITED));
    const send = () => post(`${P}/meeting-series`, series('IDX'), undefined, used);
    expect((await send()).statusCode).toBe(201);
    actAs(colleague());
    expect(answer(await send())).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    const bare = await app.inject({
      method: 'POST',
      url: `${P}/meeting-series`,
      payload: series('IDK'),
    });
    expect(answer(bare)).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
  });
});
