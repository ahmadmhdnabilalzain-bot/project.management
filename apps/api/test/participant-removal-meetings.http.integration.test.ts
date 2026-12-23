/**
 * A company that chairs a meeting series leaves (RULINGS section 21): the company the host hands
 * its records to runs the series and its meetings, and nobody else does. Real sign-in.
 */
import { randomUUID } from 'node:crypto';
import type { MeetingDetailResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import {
  PROJECT_A1,
  provisionProjectStructureFixture,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';
import { remove, seated, useScene } from './support/participant-removal.js';

let fixture: ProjectStructureFixture;
let app: StartedAuthApp;

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  app = await startAuthApp({}, undefined, fixture.database);
  useScene({ fixture, app });
  await fixture.adminExec(`update projects set code = 'LHT' where id = $1`, [PROJECT_A1]);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.postgres.stop();
});

type Person = Awaited<ReturnType<typeof seated>>;
const P = `/api/v1/projects/${PROJECT_A1}`;

/** The first Tuesday at least a week ahead: a working day, never in the past. */
const tuesday = (weeks = 1): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + ((9 - date.getUTCDay()) % 7) + 7 * weeks);
  return date.toISOString().slice(0, 10);
};

const send = (
  person: Person,
  url: string,
  payload: object = {},
  version?: number,
  method: 'POST' | 'PUT' = 'POST',
) =>
  person.browser.request(
    method,
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...(version === undefined ? {} : { 'if-match': `"${version}"` }),
    },
    undefined,
    payload,
  );

const read = async (person: Person, meetingId: string): Promise<MeetingDetailResponse> => {
  const response = await person.browser.request('GET', `${P}/meetings/${meetingId}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<MeetingDetailResponse>();
};

const command = async (
  person: Person,
  meeting: MeetingDetailResponse,
  step: string,
  payload: object = {},
  method: 'POST' | 'PUT' = 'POST',
): Promise<MeetingDetailResponse> => {
  const url = `${P}/meetings/${meeting.id}/${step}`;
  const response = await send(person, url, payload, meeting.rowVersion, method);
  expect(response.statusCode, `${step}: ${response.body}`).toBeLessThan(300);
  return response.json<MeetingDetailResponse>();
};

const move = { date: tuesday(2), time: '11:00', reason: 'The room was taken.' };

describe('a company that chairs a series is removed', () => {
  it('leaves the series and its meetings to the receiver, and to nobody else', async () => {
    const host = await seated('developer', 'developer_representative', true);
    const chair = await seated('main_contractor', 'project_manager');
    const receiver = await seated('main_contractor', 'project_manager');
    const invited = await seated('main_contractor', 'project_manager');
    const created = await send(chair, `${P}/meeting-series`, {
      code: 'WPM',
      type: 'weekly_progress',
      titleEn: 'Weekly progress meeting',
      recurrenceRrule: 'FREQ=WEEKLY',
      firstDate: tuesday(),
      time: '10:00',
      durationMin: 60,
      venueText: 'Site office',
      invitees: [{ organisationId: invited.organisationId }],
    });
    expect(created.statusCode, created.body).toBe(201);
    let meeting = created.json<MeetingDetailResponse>();
    // A draft the chair never issued goes to the receiver with the meeting.
    meeting = await command(chair, meeting, 'agenda-items', { titleEn: 'Safety', timeMin: 10 });

    const done = await remove(host.browser, chair.participantId, {
      reason: 'Left.',
      handOverTo: receiver.organisationId,
    });
    expect(done.statusCode, done.body).toBe(200);

    meeting = await read(receiver, meeting.id);
    expect(meeting.chairOrganisationId).toBe(receiver.organisationId);
    expect(meeting.agenda.map((item) => item.titleEn)).toEqual(['Safety']);

    // The removed company and a company that was only invited run nothing.
    for (const [person, status] of [
      [chair, 404],
      [invited, 403],
    ] as const) {
      const url = `${P}/meetings/${meeting.id}/reschedule`;
      const moved = await send(person, url, move, meeting.rowVersion);
      expect(moved.statusCode, moved.body).toBe(status);
      const end = await send(
        person,
        `${P}/meeting-series/${meeting.seriesId}/end`,
        { reason: 'No.' },
        meeting.seriesRowVersion,
      );
      expect(end.statusCode, end.body).toBe(404);
    }

    meeting = await command(receiver, meeting, 'reschedule', move);
    meeting = await command(receiver, meeting, 'agenda-items', { titleEn: 'Programme' });
    meeting = await command(receiver, meeting, 'issue-agenda');
    meeting = await command(receiver, meeting, 'open');
    const entries = meeting.attendees.map((each) => ({
      attendeeId: each.id,
      attendance: 'present',
    }));
    meeting = await command(receiver, meeting, 'attendance', { entries }, 'PUT');
    expect((await command(receiver, meeting, 'close')).status).toBe('held');

    // Holding it made the next one, which the receiver chairs too: it cancels, then ends.
    const listed = await receiver.browser.request(
      'GET',
      `${P}/meetings?seriesId=${meeting.seriesId}`,
    );
    const items = listed.json<{ items: { id: string; status: string }[] }>().items;
    const next = items.find((each) => each.status === 'scheduled');
    let following = await read(receiver, next?.id ?? '');
    expect(following.chairOrganisationId).toBe(receiver.organisationId);
    following = await command(receiver, following, 'cancel', { reason: 'Holiday.' });
    expect(following.status).toBe('cancelled');

    const ended = await send(
      receiver,
      `${P}/meeting-series/${meeting.seriesId}/end`,
      { reason: 'The works are finished.' },
      (await read(receiver, meeting.id)).seriesRowVersion,
    );
    expect(ended.statusCode, ended.body).toBe(200);
    expect(ended.json()).toMatchObject({ status: 'ended' });
  });
});
