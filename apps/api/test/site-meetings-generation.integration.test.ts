import { randomUUID } from 'node:crypto';
import { meetingDetailSchema, meetingListSchema, type MeetingListItem } from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { meetingGenerationRun } from '../src/modules/site/meetings/meeting-generation.js';
import { meetingGenerationJob } from '../src/modules/site/meetings/meeting-generation.job.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** The nightly generation, run as the worker runs it, over series made through the routes. */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;

const TENANT = randomUUID();
let people: ReturnType<typeof seatsOn>;
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  people = seatsOn(run, TENANT);
  database = fixture.createAppDatabase(5);
  app = await startAuthApp({}, undefined, database);
});

beforeEach(async () => {
  // One scene per test: the job looks at the whole installation.
  await run(`update meeting_series set status = 'ended', end_reason = 'test over'
              where status = 'active'`);
  vi.clearAllMocks();
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

/** A Tuesday at least two weeks ahead: always a working day. */
const tuesday = (): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + ((9 - date.getUTCDay()) % 7) + 14);
  return date.toISOString().slice(0, 10);
};

const plusDays = (date: string, days: number): string =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

/** Noon on site, `days` after the first meeting. */
const at = (days: number) => new Date(`${plusDays(tuesday(), days)}T08:00:00Z`);

interface Scene {
  readonly projectId: string;
  readonly base: string;
  readonly chair: Person;
  readonly invited: Person;
  readonly chairBrowser: Browser;
}

const signedIn = async (subject: string): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(subject);
  return browser;
};

async function scene(): Promise<Scene> {
  const projectId = randomUUID();
  const code = `P${projectId.slice(0, 6).toUpperCase()}`;
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', $3)`, [
    projectId,
    TENANT,
    code,
  ]);
  const chair = await people.seat(projectId);
  const invited = await people.seat(projectId);
  return {
    projectId,
    base: `/api/v1/projects/${projectId}`,
    chair,
    invited,
    chairBrowser: await signedIn(chair.subject),
  };
}

const post = (browser: Browser, url: string, payload: object, ifMatch?: string) =>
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

async function series(
  { base, chairBrowser, invited }: Scene,
  code: string,
  recurrenceRrule: string | null = 'FREQ=WEEKLY',
) {
  const response = await post(chairBrowser, `${base}/meeting-series`, {
    code,
    type: 'weekly_progress',
    titleEn: 'Progress',
    recurrenceRrule,
    firstDate: tuesday(),
    time: '10:00',
    durationMin: 60,
    invitees: [{ organisationId: invited.organisationId }],
  });
  expect(response.statusCode, response.body).toBe(201);
  return meetingDetailSchema.parse(response.json());
}

const meetingsOf = async (browser: Browser, base: string): Promise<MeetingListItem[]> => {
  const response = await browser.request('GET', `${base}/meetings?limit=200`);
  expect(response.statusCode, response.body).toBe(200);
  return meetingListSchema.parse(response.json()).items;
};

const generate = (now: Date, cursor?: string, signal = new AbortController().signal) => {
  let kept = cursor;
  const state = {
    read: () => Promise.resolve(kept),
    write: (value: string | undefined) => {
      kept = value;
      return Promise.resolve();
    },
  };
  return meetingGenerationRun(
    database,
    logger,
    () => now,
  )({ signal, state }).then((summary) => ({
    ...summary,
    cursor: kept,
  }));
};

describe('the nightly generation of meetings', () => {
  it('makes_the_next_meeting_of_a_series_nobody_closed', async () => {
    const here = await scene();
    const first = await series(here, 'GEN');

    const summary = await generate(at(1));

    expect(summary).toMatchObject({ generated: 1, failed: 0 });
    const invitedSees = await meetingsOf(await signedIn(here.invited.subject), here.base);
    expect(invitedSees.map((meeting) => meeting.date)).toEqual([
      first.date,
      plusDays(first.date, 7),
    ]);
    const audit = await run(
      `select actor_type, actor_id from audit_event
        where action = 'meeting.generated' and record_id = $1`,
      [invitedSees[1]?.id],
    );
    expect(audit.rows).toEqual([{ actor_type: 'system', actor_id: null }]);
  });

  it('makes_nothing_while_a_meeting_is_still_ahead', async () => {
    const here = await scene();
    await series(here, 'AHD');

    expect(await generate(at(-1))).toMatchObject({ generated: 0, failed: 0 });
    expect(await meetingsOf(here.chairBrowser, here.base)).toHaveLength(1);
  });

  it('makes_nothing_twice_when_run_again_or_beside_itself', async () => {
    const here = await scene();
    await series(here, 'TWC');

    await Promise.all([generate(at(1)), generate(at(1))]);
    const again = await generate(at(1));

    expect(again).toMatchObject({ generated: 0, failed: 0 });
    expect(await meetingsOf(here.chairBrowser, here.base)).toHaveLength(2);
  });

  it('does_not_make_the_slot_of_a_moved_meeting_again', async () => {
    const here = await scene();
    const first = await series(here, 'MOV');
    const moved = await post(
      here.chairBrowser,
      `${here.base}/meetings/${first.id}/reschedule`,
      { date: plusDays(first.date, -1), time: '10:00', reason: 'Crane lift' },
      `"${first.rowVersion}"`,
    );
    expect(moved.statusCode, moved.body).toBe(200);

    // The day after the moved meeting, which is the day of the slot it left.
    await generate(at(0));

    expect((await meetingsOf(here.chairBrowser, here.base)).map((m) => m.date)).toEqual([
      plusDays(first.date, -1),
      plusDays(first.date, 7),
    ]);
  });

  it('leaves_single_meetings_and_ended_series_alone', async () => {
    const here = await scene();
    await series(here, 'ONE', null);
    const ended = await series(here, 'END');
    const end = await post(
      here.chairBrowser,
      `${here.base}/meeting-series/${ended.seriesId}/end`,
      { reason: 'Done' },
      `"${ended.seriesRowVersion}"`,
    );
    expect(end.statusCode, end.body).toBe(200);

    expect(await generate(at(1))).toMatchObject({ generated: 0, failed: 0 });
  });

  it('gives_a_company_that_is_not_invited_nothing', async () => {
    const here = await scene();
    await series(here, 'ISO');
    const outsider = await people.seat(here.projectId);

    await generate(at(1));

    expect(await meetingsOf(await signedIn(outsider.subject), here.base)).toEqual([]);
  });

  it('skips_a_suspended_company_and_still_serves_the_others', async () => {
    const stopped = await scene();
    await series(stopped, 'STP');
    const running = await scene();
    await series(running, 'RUN');
    await run(`update participants set status = 'suspended' where id = $1`, [
      stopped.chair.participantId,
    ]);

    expect(await generate(at(1))).toMatchObject({ generated: 1, failed: 0 });
    expect(await meetingsOf(stopped.chairBrowser, stopped.base)).toHaveLength(1);
    expect(await meetingsOf(running.chairBrowser, running.base)).toHaveLength(2);
  });

  it('invites_no_company_that_has_since_been_suspended', async () => {
    const here = await scene();
    await series(here, 'INV');
    await run(`update participants set status = 'suspended' where id = $1`, [
      here.invited.participantId,
    ]);

    await generate(at(1));

    const made = (await meetingsOf(here.chairBrowser, here.base))[1];
    const attendees = await run(`select 1 from meeting_attendees where record_id = $1`, [made?.id]);
    expect(attendees.rowCount).toBe(0);
  });

  it('counts_a_series_that_fails_and_goes_on_with_the_rest', async () => {
    const broken = await scene();
    await series(broken, 'BRK');
    const sound = await scene();
    await series(sound, 'SND');
    // Without a project code no number can be given.
    await run(`update projects set code = null where id = $1`, [broken.projectId]);

    const summary = await generate(at(1));

    expect(summary).toMatchObject({ generated: 1, failed: 1 });
    expect(await meetingsOf(sound.chairBrowser, sound.base)).toHaveLength(2);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'MEETING_GENERATION_FAILED' }),
      expect.any(String),
    );
    await run(`update projects set code = $2 where id = $1`, [broken.projectId, 'BRKX']);
  });

  it('stops_when_asked_and_goes_on_from_there_next_time', async () => {
    const here = await scene();
    await series(here, 'CUR');
    const stopped = new AbortController();
    stopped.abort();

    const first = await generate(at(1), undefined, stopped.signal);
    expect(first).toMatchObject({ generated: 0 });

    const last = await generate(at(1), first.cursor);
    expect(last).toMatchObject({ generated: 1, cursor: undefined });
  });

  it('is_a_job_of_the_site_module_that_runs_once_a_day', () => {
    expect(meetingGenerationJob).toMatchObject({
      name: 'site.meeting-generation',
      module: 'site',
      everyMs: 86_400_000,
    });
  });
});
