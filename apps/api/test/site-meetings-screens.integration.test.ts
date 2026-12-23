import { randomUUID } from 'node:crypto';
import {
  meetingChoicesSchema,
  meetingListSchema,
  type MeetingPageResponse,
  meetingPageSchema,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** What the meeting screens read, as a signed-in browser reads it. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
let people: ReturnType<typeof seatsOn>;
let chair: Person;
let invited: Person;
let chairBrowser: Browser;
let invitedBrowser: Browser;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

const signedIn = async (subject: string): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(subject);
  return browser;
};

const nameOf = async (person: Person, name: string, companyEn: string, companyAr: string) => {
  await run(`update users set display_name = $1 where id = $2`, [name, person.userId]);
  await run(`update organisations set legal_name_en = $1, legal_name_ar = $2 where id = $3`, [
    companyEn,
    companyAr,
    person.organisationId,
  ]);
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
  chair = await people.seat(PROJECT);
  invited = await people.seat(PROJECT);
  await nameOf(chair, 'Chair Person', 'Chair Contracting', 'مقاولات الرئيس');
  await nameOf(invited, 'Invited Person', 'Invited Contracting', 'المقاولات المدعوة');
  chairBrowser = await signedIn(chair.subject);
  invitedBrowser = await signedIn(invited.subject);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const command = (
  browser: Browser,
  method: 'POST' | 'PUT',
  url: string,
  payload: object,
  ifMatch?: string,
) =>
  browser.request(
    method,
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
    },
    undefined,
    payload,
  );

const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);

/** A Tuesday at least two weeks ahead: always a working day. */
const tuesday = (): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + ((9 - date.getUTCDay()) % 7) + 14);
  return date.toISOString().slice(0, 10);
};

const create = async (code: string, firstDate = tuesday()): Promise<string> => {
  const response = await command(chairBrowser, 'POST', `${BASE}/meeting-series`, {
    code,
    type: 'weekly_progress',
    titleEn: 'Progress',
    titleAr: 'التقدم',
    recurrenceRrule: 'FREQ=WEEKLY',
    firstDate,
    time: '10:00',
    durationMin: 60,
    invitees: [
      { organisationId: chair.organisationId, userId: chair.userId },
      { organisationId: invited.organisationId, userId: invited.userId },
    ],
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
};

const page = async (browser: Browser, meetingId: string): Promise<MeetingPageResponse> => {
  const response = await browser.request('GET', `${BASE}/meetings/${meetingId}`);
  expect(response.statusCode, response.body).toBe(200);
  return meetingPageSchema.parse(response.json());
};

describe('GET meetings/{meetingId}', () => {
  it('offers_the_chair_its_actions_and_an_invited_company_none', async () => {
    const id = await create('ACT');

    const mine = await page(chairBrowser, id);
    const theirs = await page(invitedBrowser, id);

    expect(mine.actions).toEqual(['addAgendaItem', 'reschedule', 'cancel', 'endSeries']);
    expect(theirs.actions).toEqual([]);
  });

  it('follows_the_meeting_through_its_states', async () => {
    const id = await create('FLW');
    const step = async (verb: string, payload: object = {}, method: 'POST' | 'PUT' = 'POST') => {
      const { rowVersion } = await page(chairBrowser, id);
      const response = await command(
        chairBrowser,
        method,
        `${BASE}/meetings/${id}/${verb}`,
        payload,
        `"${rowVersion}"`,
      );
      expect(response.statusCode, response.body).toBeLessThan(300);
      return (await page(chairBrowser, id)).actions;
    };

    expect(await step('agenda-items', { titleEn: 'Safety' })).toEqual([
      'addAgendaItem',
      'issueAgenda',
      'reschedule',
      'cancel',
      'endSeries',
    ]);
    expect(await step('issue-agenda')).toEqual(['open', 'reschedule', 'cancel', 'endSeries']);
    expect(await step('open')).toEqual(['recordAttendance', 'close', 'endSeries']);
    const { attendees } = await page(chairBrowser, id);
    const entries = attendees.map(({ id: attendeeId }) => ({
      attendeeId,
      attendance: 'present',
    }));
    await step('attendance', { entries }, 'PUT');
    expect(await step('close')).toEqual(['recordAttendance', 'endSeries']);
  });

  it('names_companies_to_everyone_and_people_only_to_their_own_company', async () => {
    const id = await create('NAM');

    const theirs = await page(invitedBrowser, id);

    expect(theirs.chairName).toEqual({ nameEn: 'Chair Contracting', nameAr: 'مقاولات الرئيس' });
    const seen = theirs.attendees.map((attendee) => [
      attendee.organisationName.nameEn,
      attendee.personName,
      attendee.isCaller,
    ]);
    expect(seen).toContainEqual(['Chair Contracting', null, false]);
    expect(seen).toContainEqual(['Invited Contracting', 'Invited Person', true]);
    expect(JSON.stringify(theirs)).not.toContain('Chair Person');
  });

  it('names_and_serves_the_company_that_holds_the_originator_grant', async () => {
    const id = await create('RUN');
    const { seriesId } = await page(chairBrowser, id);
    // As a hand-over leaves it: the records are run by another company than the one that made them.
    await run(
      `update record_party_grant set grant_role = case when org_id = $1 then 'originator' else 'copy' end
        where record_id in ($2, $3)`,
      [invited.organisationId, id, seriesId],
    );

    const theirs = await page(invitedBrowser, id);
    const before = await page(chairBrowser, id);
    const list = await invitedBrowser.request('GET', `${BASE}/meetings?limit=200`);

    expect(theirs.chairName.nameEn).toBe('Invited Contracting');
    expect(theirs.actions).toContain('reschedule');
    expect(before.actions).toEqual([]);
    expect(
      meetingListSchema.parse(list.json()).items.find((item) => item.id === id)?.chairName.nameEn,
    ).toBe('Invited Contracting');
  });

  it('marks_a_weekend_as_a_day_off', async () => {
    const saturday = new Date(`${day(21)}T00:00:00Z`);
    saturday.setUTCDate(saturday.getUTCDate() + ((6 - saturday.getUTCDay() + 7) % 7));
    const id = await create('OFF', saturday.toISOString().slice(0, 10));

    expect((await page(chairBrowser, id)).nonWorkingDay).toBe(true);
  });
});

describe('GET meetings', () => {
  it('titles_each_meeting_and_says_who_may_start_a_series', async () => {
    const id = await create('LST');

    const response = await chairBrowser.request('GET', `${BASE}/meetings?limit=200`);
    expect(response.statusCode, response.body).toBe(200);
    const list = meetingListSchema.parse(response.json());

    expect(list.canCreate).toBe(true);
    expect(list.items.find((item) => item.id === id)).toMatchObject({
      titleEn: 'Progress',
      titleAr: 'التقدم',
      chairName: { nameEn: 'Chair Contracting' },
      nonWorkingDay: false,
    });
  });
});

describe('GET meeting-choices', () => {
  it('lists_the_companies_on_the_project_and_only_the_own_people', async () => {
    const response = await chairBrowser.request('GET', `${BASE}/meeting-choices`);
    expect(response.statusCode, response.body).toBe(200);
    const choices = meetingChoicesSchema.parse(response.json());

    expect(choices.companies.map(({ nameEn, isOwn }) => [nameEn, isOwn]).sort()).toEqual([
      ['Chair Contracting', true],
      ['Invited Contracting', false],
    ]);
    expect(choices.people).toEqual([{ userId: chair.userId, name: 'Chair Person' }]);
    expect(response.body).not.toContain('Invited Person');
  });

  it('offers_no_company_that_is_only_invited_or_was_removed', async () => {
    const asked = await people.seat(PROJECT);
    const gone = await people.seat(PROJECT);
    await nameOf(asked, 'Asked Person', 'Asked Contracting', 'المقاولات المطلوبة');
    await nameOf(gone, 'Gone Person', 'Gone Contracting', 'المقاولات السابقة');
    await run(`update participants set status = 'invited' where id = $1`, [asked.participantId]);
    await run(`update participants set status = 'removed' where id = $1`, [gone.participantId]);

    const response = await chairBrowser.request('GET', `${BASE}/meeting-choices`);
    expect(response.statusCode, response.body).toBe(200);
    const names = meetingChoicesSchema
      .parse(response.json())
      .companies.map((company) => company.nameEn);

    expect(names).toContain('Invited Contracting');
    expect(names).not.toContain('Asked Contracting');
    expect(names).not.toContain('Gone Contracting');
  });

  it('answers_404_on_a_project_the_company_is_not_on', async () => {
    const elsewhere = randomUUID();
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Mall', 'MLL')`, [
      elsewhere,
      TENANT,
    ]);

    const response = await chairBrowser.request(
      'GET',
      `/api/v1/projects/${elsewhere}/meeting-choices`,
    );
    // The same route answers on a project of its own, so the 404 is about the project.
    expect((await chairBrowser.request('GET', `${BASE}/meeting-choices`)).statusCode).toBe(200);

    expect(response.statusCode, response.body).toBe(404);
  });

  it('is_refused_to_a_suspended_company_which_still_reads_without_actions', async () => {
    const stopped = await people.seat(PROJECT);
    const browser = await signedIn(stopped.subject);
    const own = await command(browser, 'POST', `${BASE}/meeting-series`, {
      code: 'SUS',
      type: 'custom',
      titleEn: 'Own',
      firstDate: tuesday(),
      time: '10:00',
      durationMin: 30,
      invitees: [{ organisationId: chair.organisationId }],
    });
    const { id } = own.json<{ id: string }>();
    await run(`update participants set status = 'suspended' where id = $1`, [
      stopped.participantId,
    ]);

    const choices = await browser.request('GET', `${BASE}/meeting-choices`);

    expect(choices.statusCode, choices.body).toBe(403);
    expect((await page(browser, id)).actions).toEqual([]);
    const list = await browser.request('GET', `${BASE}/meetings`);
    expect(meetingListSchema.parse(list.json()).canCreate).toBe(false);
  });

  it('is_refused_to_a_person_whose_seat_was_taken_away', async () => {
    const leaver = await people.seat(PROJECT);
    const browser = await signedIn(leaver.subject);
    expect((await browser.request('GET', `${BASE}/meeting-choices`)).statusCode).toBe(200);
    await run(`update project_members set deleted_at = now() where participant_id = $1`, [
      leaver.participantId,
    ]);

    const response = await browser.request('GET', `${BASE}/meeting-choices`);

    expect([403, 404], response.body).toContain(response.statusCode);
  });
});
