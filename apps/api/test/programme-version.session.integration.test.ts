/** Saved versions and the comparison through real sessions (design programme.md §6). */
import { randomUUID } from 'node:crypto';
import type { ProgrammeComparison, ProgrammeVersion, ProgrammeVersions } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  activity,
  BASE,
  fixture,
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

const VERSIONS = `${BASE}/versions`;
const FIRST = randomUUID();
const SECOND = randomUUID();
const THIRD = randomUUID();
let calendarId = '';

const change = async (body: object) => {
  const main = await signedIn('main');
  const { rowVersion } = await read(main);
  const response = await send(main, `${BASE}/changes`, body, { ifMatch: rowVersion });
  expect(response.statusCode, response.body).toBe(200);
};

const save = async (name: string, key?: string) => {
  const response = await send(
    await signedIn('main'),
    VERSIONS,
    { name },
    key === undefined ? {} : { key },
  );
  expect(response.statusCode, response.body).toBe(201);
  return response.json<ProgrammeVersion>();
};

beforeAll(startProgrammeApp);
beforeAll(async () => {
  const main = await signedIn('main');
  expect((await send(main, BASE, { projectStart: '2027-01-04' })).statusCode).toBe(201);
  calendarId = (await read(main)).calendars[0]?.id ?? '';
  await change({
    upsertActivities: [
      activity(FIRST, 'A10', calendarId, { durationDays: 5 }),
      activity(SECOND, 'A20', calendarId, { durationDays: 2 }),
    ],
    upsertLinks: [{ predecessorId: FIRST, successorId: SECOND, type: 'FS', lagDays: 0 }],
  });
});
afterAll(stopProgrammeApp);

describe('saved versions of the programme', () => {
  let first: ProgrammeVersion;

  it('waits_for_the_change_in_progress_before_it_saves_a_version', async () => {
    const holder = await fixture.adminPool.connect();
    await holder.query('begin');
    // A share lock lets readers through: only a save that takes the row for itself waits.
    await holder.query('select 1 from programme where project_id = $1 for share', [PROJECT]);
    const main = await signedIn('main');
    let isSaved = false;
    const saving = send(main, VERSIONS, { name: 'Held' }).then((response) => {
      isSaved = true;
      return response;
    });
    try {
      await vi.waitFor(async () => {
        const blocked = await run(
          `select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
          [],
        );
        expect(blocked.rows).toEqual([{ n: 1 }]);
      });
      expect(isSaved).toBe(false);
    } finally {
      await holder.query('rollback');
      holder.release();
    }
    const response = await saving;
    expect(response.statusCode, response.body).toBe(201);
    await run('delete from programme_version_activity where version_id = $1', [
      response.json<ProgrammeVersion>().id,
    ]);
    await run('delete from programme_version where id = $1', [
      response.json<ProgrammeVersion>().id,
    ]);
  });

  it('numbers_each_saved_version_and_saves_once_for_one_key', async () => {
    const key = randomUUID();

    first = await save('Tender programme', key);
    const again = await save('Tender programme', key);

    expect(first).toMatchObject({ number: 1, name: 'Tender programme', dataDate: null });
    expect(first.projectFinish).toBe('2027-01-12');
    expect(again.id).toBe(first.id);
    const list = await (await signedIn('consultant')).request('GET', VERSIONS);
    expect(list.json<ProgrammeVersions>().versions.map((v) => v.number)).toEqual([1]);
  });

  it('says_what_moved_was_added_and_was_removed_in_working_days', async () => {
    await change({
      upsertActivities: [
        activity(FIRST, 'A10', calendarId, { durationDays: 8 }),
        activity(THIRD, 'A30', calendarId, { durationDays: 1 }),
      ],
      removeActivityIds: [SECOND],
    });
    const developer = await signedIn('developer');

    const response = await developer.request('GET', `${VERSIONS}/${first.id}/comparison`);

    expect(response.statusCode, response.body).toBe(200);
    const comparison = response.json<ProgrammeComparison>();
    expect(comparison.version.id).toBe(first.id);
    expect(comparison.activities).toMatchObject([
      { code: 'A10', movement: 'moved', startMovedDays: 0, finishMovedDays: 3 },
      { code: 'A20', movement: 'removed', savedStart: '2027-01-11', start: null },
      { code: 'A30', movement: 'added', savedStart: null, finishMovedDays: null },
    ]);
  });

  it('keeps_what_was_saved_when_the_programme_changes_again', async () => {
    await change({
      upsertActivities: [activity(FIRST, 'B99', calendarId, { durationDays: 1 })],
    });

    const response = await (
      await signedIn('main')
    ).request('GET', `${VERSIONS}/${first.id}/comparison`);

    const saved = response
      .json<ProgrammeComparison>()
      .activities.find((a) => a.activityId === FIRST);
    expect(saved).toMatchObject({ code: 'B99', savedFinish: '2027-01-08' });
  });

  it.each([
    ['consultant', 403],
    ['developer', 403],
    ['secondMain', 404],
    ['otherContractor', 404],
    ['outsider', 404],
  ] as const)('is_not_saved_by_the_%s', async (party, status) => {
    const response = await send(await signedIn(party), VERSIONS, { name: 'Mine' });

    expect(response.statusCode, response.body).toBe(status);
  });

  it.each(['secondMain', 'otherContractor', 'outsider'] as const)(
    'is_not_shown_to_the_%s',
    async (party) => {
      const browser = await signedIn(party);
      const answers = [
        await browser.request('GET', VERSIONS),
        await browser.request('GET', `${VERSIONS}/${first.id}/comparison`),
      ];

      expect(answers.map((a) => a.statusCode)).toEqual([404, 404]);
      expect(answers.map((a) => a.body).join('')).not.toContain('Tender programme');
    },
  );

  it('answers_not_found_for_a_version_that_does_not_exist', async () => {
    const response = await (
      await signedIn('main')
    ).request('GET', `${VERSIONS}/${randomUUID()}/comparison`);

    expect(response.statusCode).toBe(404);
  });

  it('refuses_a_name_that_holds_an_amount', async () => {
    const response = await send(await signedIn('main'), VERSIONS, { name: 'AED 500,000 plan' });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json<{ code: string }>().code).toBe('MONEY_IN_TEXT');
  });

  it('refuses_a_version_past_the_limit', async () => {
    await run(
      `insert into programme_version
         (tenant_id, project_id, id, number, owner_org_id, name, saved_by)
       select $1, $2, gen_random_uuid(), n, $3, 'Filler', $4 from generate_series(2, 200) n`,
      [TENANT, PROJECT, people.main.organisationId, people.main.userId],
    );

    const response = await send(await signedIn('main'), VERSIONS, { name: 'One more' });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json<{ code: string }>().code).toBe('PROGRAMME_VERSIONS_FULL');
  });

  it.each(['programme_version', 'programme_version_activity'])(
    'cannot_be_changed_or_removed_by_the_runtime_role_(%s)',
    async (table) => {
      const attempt = (statement: string) =>
        fixture
          .createAppDatabase(1)
          .withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
            tx.execute(sql.raw(statement)),
          );

      for (const statement of [
        `delete from ${table}`,
        `update ${table} set project_id = project_id`,
      ]) {
        await expect(attempt(statement)).rejects.toMatchObject({
          cause: { message: expect.stringContaining('permission denied') as string },
        });
      }
    },
  );
});
