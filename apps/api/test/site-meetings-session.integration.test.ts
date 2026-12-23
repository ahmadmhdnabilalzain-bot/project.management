import { randomUUID } from 'node:crypto';
import { meetingDetailSchema, meetingSeriesSchema } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { seatsOn } from './support/seats.js';

/** Ending a series as a signed-in browser does it, with the principal the session builds. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
let people: ReturnType<typeof seatsOn>;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const signedIn = async (subject: string): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(subject);
  return browser;
};

const send = (browser: Browser, url: string, payload: object, ifMatch?: string) =>
  browser.request(
    'POST',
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

describe('POST meeting-series/{seriesId}/end with a session', () => {
  it('ends_it_for_the_chair_and_answers_404_to_another_company', async () => {
    const chair = await people.seat(PROJECT);
    const other = await people.seat(PROJECT);
    const browser = await signedIn(chair.subject);
    const firstDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    const created = await send(browser, `${BASE}/meeting-series`, {
      code: 'SES',
      type: 'weekly_progress',
      titleEn: 'Progress',
      recurrenceRrule: 'FREQ=WEEKLY',
      firstDate,
      time: '10:00',
      durationMin: 60,
      invitees: [{ organisationId: other.organisationId }],
    });
    expect(created.statusCode, created.body).toBe(201);
    const meeting = meetingDetailSchema.parse(created.json());
    const url = `${BASE}/meeting-series/${meeting.seriesId}/end`;
    const version = `"${meeting.seriesRowVersion}"`;
    const body = { reason: 'Done' };

    const theirs = await send(await signedIn(other.subject), url, body, version);
    expect(theirs.statusCode, theirs.body).toBe(404);

    const own = await send(browser, url, body, version);
    expect(own.statusCode, own.body).toBe(200);
    expect(meetingSeriesSchema.parse(own.json()).cancelledMeetingIds).toEqual([meeting.id]);
  });
});
