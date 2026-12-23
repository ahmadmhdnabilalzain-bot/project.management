/**
 * People are told about their meetings: meetings are made and changed through a signed-in session,
 * the planner is built from the application's own registration, and what a person was told is read
 * from the feed through their own session.
 */
import { randomUUID } from 'node:crypto';
import { meetingDetailSchema } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  notificationListSchema,
  type NotificationResponse,
} from '../src/modules/platform/notifications/http/notification.contract.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { meetingNoticeDelivery } from './support/meeting-notices.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let deliver: ReturnType<typeof meetingNoticeDelivery>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
let people: ReturnType<typeof seatsOn>;
const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  const database = fixture.createAppDatabase(6);
  app = await startAuthApp({}, undefined, database);
  deliver = meetingNoticeDelivery(fixture, database, TENANT, PROJECT);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const signedIn = async (person: Person): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
};

const post = async (browser: Browser, url: string, payload: object, ifMatch?: number) => {
  const response = await browser.request(
    'POST',
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...(ifMatch === undefined ? {} : { 'if-match': `"${ifMatch}"` }),
    },
    undefined,
    payload,
  );
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json<unknown>();
};

const inDays = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

let codes = 0;
async function series(chair: Browser, invitees: readonly object[]) {
  codes += 1;
  const created = await post(chair, `${BASE}/meeting-series`, {
    code: `N${codes}`,
    type: 'weekly_progress',
    titleEn: `Progress ${codes}`,
    titleAr: `التقدم ${codes}`,
    recurrenceRrule: 'FREQ=WEEKLY',
    firstDate: inDays(14),
    time: '10:00',
    durationMin: 60,
    venueText: 'Site office',
    invitees,
  });
  return meetingDetailSchema.parse(created);
}

async function feed(person: Person, locale = 'en'): Promise<NotificationResponse[]> {
  await run('update users set locale = $2 where id = $1', [person.userId, locale]);
  const browser = await signedIn(person);
  const response = await browser.request('GET', '/api/v1/me/notifications?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return notificationListSchema.parse(response.json()).data.reverse();
}

const about = async (person: Person, ids: readonly string[]) =>
  (await feed(person)).filter(({ record }) => ids.includes(record.id));

const kinds = (notices: readonly NotificationResponse[]) => notices.map(({ typeKey }) => typeKey);

describe('an invitation to a series', () => {
  it('tells the invited company once, with the title, the time in Dubai, the place and a link', async () => {
    const chair = await people.seat(PROJECT);
    const guest = await people.seat(PROJECT);
    const stranger = await people.seat(PROJECT);
    const meeting = await series(await signedIn(chair), [{ organisationId: guest.organisationId }]);

    await deliver();
    await deliver();

    const [notice, ...more] = await about(guest, [meeting.seriesId]);
    expect(more).toEqual([]);
    expect(notice).toMatchObject({
      typeKey: 'site.meeting_invited',
      title: 'You are invited to a meeting series',
      record: {
        type: 'meeting_series',
        title: meeting.titleEn,
        place: 'Site office',
        when: expect.stringMatching(/10:00.*\(GST\)$/) as unknown,
        deepLink: `/projects/${PROJECT}/meetings/${meeting.id}`,
      },
    });
    const [arabic] = await feed(guest, 'ar');
    expect(arabic).toMatchObject({
      title: 'دعوة إلى سلسلة اجتماعات',
      record: { title: 'التقدم 1' },
    });
    await expect(about(chair, [meeting.seriesId])).resolves.toEqual([]);
    await expect(about(stranger, [meeting.seriesId])).resolves.toEqual([]);
  });

  it('tells only the people named, never the one who did it', async () => {
    const chair = await people.seat(PROJECT);
    const guest = await people.seat(PROJECT);
    const colleague = await people.colleague(PROJECT, guest);
    const mine = await people.colleague(PROJECT, chair);
    const meeting = await series(await signedIn(chair), [
      { organisationId: guest.organisationId, userId: guest.userId },
      { organisationId: chair.organisationId },
    ]);

    await deliver();

    expect(await about(guest, [meeting.seriesId])).toHaveLength(1);
    expect(await about(mine, [meeting.seriesId])).toHaveLength(1);
    await expect(about(colleague, [meeting.seriesId])).resolves.toEqual([]);
    await expect(about(chair, [meeting.seriesId])).resolves.toEqual([]);
  });

  it('tells a suspended company what it may still read, and a removed one nothing', async () => {
    const chair = await people.seat(PROJECT);
    const suspended = await people.seat(PROJECT);
    const removed = await people.seat(PROJECT);
    const meeting = await series(await signedIn(chair), [
      { organisationId: suspended.organisationId },
      { organisationId: removed.organisationId },
    ]);
    await run(`update participants set status = 'suspended' where id = $1`, [
      suspended.participantId,
    ]);
    await run(`update participants set status = 'removed' where id = $1`, [removed.participantId]);

    await deliver();

    expect(await about(suspended, [meeting.seriesId])).toHaveLength(1);
    const told = await run('select 1 from notification where recipient_user_id = $1', [
      removed.userId,
    ]);
    expect(told.rowCount).toBe(0);
  });
});

describe('who may be told and who may read', () => {
  const noticesOf = async (userId: string): Promise<number> =>
    (await run('select 1 from notification where recipient_user_id = $1', [userId])).rowCount ?? 0;

  it('writes nothing for a colleague whose role may not view meetings', async () => {
    const chair = await people.seat(PROJECT);
    const guest = await people.seat(PROJECT);
    const foreman = await people.colleague(PROJECT, guest, 'foreman');
    await series(await signedIn(chair), [{ organisationId: guest.organisationId }]);

    await deliver();

    await expect(noticesOf(guest.userId)).resolves.toBe(1);
    await expect(noticesOf(foreman.userId)).resolves.toBe(0);
  });

  it('stops showing a notice once the company no longer holds the record', async () => {
    const chair = await people.seat(PROJECT);
    const guest = await people.seat(PROJECT);
    const meeting = await series(await signedIn(chair), [{ organisationId: guest.organisationId }]);
    await deliver();
    expect(await about(guest, [meeting.seriesId])).toHaveLength(1);

    await run('delete from record_party_grant where record_id = $1 and org_id = $2', [
      meeting.seriesId,
      guest.organisationId,
    ]);

    await expect(about(guest, [meeting.seriesId])).resolves.toEqual([]);
  });

  it('tells a main contractor that keeps a record-only guest, those who may look after it', async () => {
    const chair = await people.seat(PROJECT);
    const manager = await people.colleague(PROJECT, chair);
    const reader = await people.colleague(PROJECT, chair, 'site_engineer');
    const subcontractor = await people.organisation('Sub');
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
          access_mode)
       values ($1, $2, $3, $4, 'domestic_subcontractor', 'active', 'record_only')`,
      [randomUUID(), TENANT, PROJECT, subcontractor],
    );
    // Only this project's chair is its main contractor for the choice to be certain.
    await run(`update participants set created_at = now() - interval '10 years' where id = $1`, [
      chair.participantId,
    ]);
    const meeting = await series(await signedIn(chair), [{ organisationId: subcontractor }]);

    await deliver();

    expect(await about(manager, [meeting.seriesId])).toHaveLength(1);
    await expect(noticesOf(reader.userId)).resolves.toBe(0);
    await expect(noticesOf(chair.userId)).resolves.toBe(0);
  });
});

describe('a meeting that changes on its own', () => {
  const setUp = async () => {
    const chair = await people.seat(PROJECT);
    const guest = await people.seat(PROJECT);
    const browser = await signedIn(chair);
    const meeting = await series(browser, [{ organisationId: guest.organisationId }]);
    await deliver();
    const url = `${BASE}/meetings/${meeting.id}`;
    const move = (days: number, version: number) =>
      post(
        browser,
        `${url}/reschedule`,
        { date: inDays(days), time: '14:30', reason: 'Crane', acknowledgeNonWorkingDay: true },
        version,
      ).then((body) => meetingDetailSchema.parse(body));
    return { chair, guest, browser, meeting, url, move };
  };

  it('tells of a move once, and says nothing of a move that was overtaken', async () => {
    const { guest, meeting, move } = await setUp();
    const first = await move(15, meeting.rowVersion);
    await move(16, first.rowVersion);

    // Both arrive late, the older one twice.
    await deliver();
    await deliver();

    const notices = await about(guest, [meeting.id]);
    expect(kinds(notices)).toEqual(['site.meeting_moved']);
    expect(notices[0]?.record.when).toContain('14:30');
  });

  it('says nothing when a date is confirmed without moving the meeting', async () => {
    const { guest, browser, meeting, url } = await setUp();
    await post(
      browser,
      `${url}/reschedule`,
      { date: meeting.date, time: '10:00', reason: 'Holiday', acknowledgeNonWorkingDay: true },
      meeting.rowVersion,
    );

    await deliver();

    expect(kinds(await about(guest, [meeting.id]))).toEqual([]);
  });

  it('tells of a cancellation with its reason, and nothing of the meeting that follows', async () => {
    const { guest, browser, meeting, url } = await setUp();
    await post(browser, `${url}/cancel`, { reason: 'Eid holiday' }, meeting.rowVersion);

    await deliver();

    const notices = (await feed(guest)).filter((n) => n.typeKey !== 'site.meeting_invited');
    expect(kinds(notices)).toEqual(['site.meeting_cancelled']);
    expect(notices[0]?.record).toMatchObject({ id: meeting.id, note: 'Eid holiday' });
  });

  it('tells of an issued agenda without any of its items', async () => {
    const { guest, browser, meeting, url } = await setUp();
    const item = { titleEn: 'Claim of one company', timeMin: 10 };
    const added = meetingDetailSchema.parse(
      await post(browser, `${url}/agenda-items`, item, meeting.rowVersion),
    );
    await post(browser, `${url}/issue-agenda`, {}, added.rowVersion);

    await deliver();

    const notices = await about(guest, [meeting.id]);
    expect(kinds(notices)).toEqual(['site.meeting_agenda_issued']);
    expect(JSON.stringify(notices)).not.toContain('Claim of one company');
  });

  it('tells nothing of an agenda once the meeting is cancelled', async () => {
    const { guest, browser, meeting, url } = await setUp();
    const added = meetingDetailSchema.parse(
      await post(browser, `${url}/agenda-items`, { titleEn: 'A', timeMin: 5 }, meeting.rowVersion),
    );
    const issued = meetingDetailSchema.parse(
      await post(browser, `${url}/issue-agenda`, {}, added.rowVersion),
    );
    await post(browser, `${url}/cancel`, { reason: 'Rain' }, issued.rowVersion);

    await deliver();

    expect(kinds(await about(guest, [meeting.id]))).toEqual(['site.meeting_cancelled']);
  });

  it('sends one notice when the series ends, with the reason, and none per meeting', async () => {
    const { guest, browser, meeting } = await setUp();
    await post(
      browser,
      `${BASE}/meeting-series/${meeting.seriesId}/end`,
      { reason: 'Handed over' },
      meeting.seriesRowVersion,
    );

    await deliver();
    await deliver();

    const notices = await about(guest, [meeting.seriesId, meeting.id]);
    expect(kinds(notices)).toEqual(['site.meeting_invited', 'site.meeting_series_ended']);
    expect(notices[1]?.record).toMatchObject({ note: 'Handed over', status: 'ended' });
  });
});
