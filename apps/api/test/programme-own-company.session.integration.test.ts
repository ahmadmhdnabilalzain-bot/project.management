/**
 * The own-company view of another main contractor (design programme.md §5): through real sessions,
 * and by reading the tables as the application's role does, where row security alone holds.
 */
import { randomUUID } from 'node:crypto';
import type {
  Commitment,
  LookAhead,
  Programme,
  ProgrammeComparison,
  ProgrammeVersion,
  ProgrammeVersions,
  WeeklyPlan,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { weekOf } from '../src/modules/programme/weekly-plan.rules.js';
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

const TODAY = dubaiDateOf(new Date());
const WEEK = weekOf(TODAY, TODAY).weekStart;
const THEIRS = randomUUID();
const MINE = randomUUID();
const MINE_AFTER = randomUUID();
const UNNAMED = randomUUID();

type Party = Parameters<typeof signedIn>[0];
const orgOf = (party: Party) => people[party].organisationId;

/** What the second main contractor is shown: nothing of the others, checked in every answer. */
const second = async <T>(path: string) => {
  const response = await (await signedIn('secondMain')).request('GET', `${BASE}${path}`);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.body).not.toContain('SECRET');
  return response.json<T>();
};

const commit = async (party: Party, activityId: string, company: Party) =>
  send(await signedIn(party), `${BASE}/commitments`, {
    week: WEEK,
    activityId,
    companyOrgId: orgOf(company),
  });

let version: ProgrammeVersion;
let theirCommitment: Commitment;

beforeAll(startProgrammeApp);
beforeAll(async () => {
  const main = await signedIn('main');
  expect((await send(main, BASE, { projectStart: WEEK })).statusCode).toBe(201);
  const { rowVersion, calendars } = await read(main);
  const calendarId = calendars[0]?.id ?? '';
  const of = (id: string, code: string, company: Party | null, nameEn: string) =>
    activity(id, code, calendarId, {
      nameEn,
      responsibleOrgId: company === null ? null : orgOf(company),
    });
  const change = await send(
    main,
    `${BASE}/changes`,
    {
      settings: { projectStart: WEEK, dataDate: WEEK, mustFinishBy: '2027-06-30' },
      upsertActivities: [
        of(THEIRS, 'A10', 'main', 'SECRET piling'),
        of(MINE, 'B10', 'secondMain', 'Facade frames'),
        of(MINE_AFTER, 'B20', 'secondMain', 'Facade glass'),
        of(UNNAMED, 'C10', null, 'SECRET unnamed work'),
      ],
      upsertLinks: [
        { predecessorId: THEIRS, successorId: MINE, type: 'FS', lagDays: 0 },
        { predecessorId: MINE, successorId: MINE_AFTER, type: 'FS', lagDays: 0 },
      ],
    },
    { ifMatch: rowVersion },
  );
  expect(change.statusCode, change.body).toBe(200);
  const saved = await send(main, `${BASE}/versions`, { name: 'Tender programme' });
  expect(saved.statusCode, saved.body).toBe(201);
  version = saved.json<ProgrammeVersion>();
  const theirs = await commit('main', THEIRS, 'main');
  expect(theirs.statusCode, theirs.body).toBe(201);
  theirCommitment = theirs.json<Commitment>();
});
afterAll(stopProgrammeApp);

describe('the programme as another main contractor sees it', () => {
  it('holds_its_own_activities_the_links_between_them_and_no_total', async () => {
    const programme = await second<Programme>('');

    expect(programme.activities.map((a) => a.code)).toEqual(['B10', 'B20']);
    expect(programme.links).toMatchObject([{ predecessorId: MINE, successorId: MINE_AFTER }]);
    expect(programme).toMatchObject({
      isOwnCompanyView: true,
      projectFinish: null,
      mustFinishBy: null,
    });
  });

  it('gets_a_file_of_its_own_activities_and_the_breakdown_to_place_them', async () => {
    const browser = await signedIn('secondMain');
    const file = await browser.request('GET', `${BASE}/export.xer`);

    expect(file.statusCode, file.body).toBe(200);
    expect(file.body).toContain('B10');
    expect(file.body).not.toMatch(/A10|C10|SECRET/);
    expect((await browser.request('GET', `${BASE}/nodes`)).statusCode).toBe(200);
  });

  it('leaves_the_whole_programme_to_the_owner_the_consultant_and_the_developer', async () => {
    for (const party of ['main', 'consultant', 'developer'] as const) {
      const programme = await read(await signedIn(party));

      expect(programme.activities.map((a) => a.code).sort()).toEqual(['A10', 'B10', 'B20', 'C10']);
      expect(programme.links).toHaveLength(2);
      expect(programme.isOwnCompanyView).toBe(false);
    }
  });

  it('says_only_that_something_before_its_work_is_open', async () => {
    const own = await second<LookAhead>('/look-ahead');
    const whole = await read(await signedIn('consultant'));

    expect(own.activities.map((a) => [a.code, a.isHeldByOthers, a.waitingOn.length])).toEqual([
      ['B10', true, 0],
      ['B20', false, 1],
    ]);
    expect(whole.links).toHaveLength(2);
  });

  it('is_told_nothing_of_the_kind_in_the_whole_view', async () => {
    const response = await (await signedIn('main')).request('GET', `${BASE}/look-ahead`);

    const { activities } = response.json<LookAhead>();

    expect(activities.map((a) => a.isHeldByOthers)).toEqual([false, false, false, false]);
  });

  it('works_out_again_what_is_held_at_every_change', async () => {
    await run(`update programme_activity set held_by_others = false where id = $1`, [MINE]);
    const main = await signedIn('main');
    const { rowVersion } = await read(main);
    const change = await send(
      main,
      `${BASE}/changes`,
      { settings: { mustFinishBy: '2027-07-30' } },
      { ifMatch: rowVersion },
    );
    expect(change.statusCode, change.body).toBe(200);

    const held = await run(`select held_by_others from programme_activity where id = $1`, [MINE]);

    expect(held.rows).toEqual([{ held_by_others: true }]);
  });

  it('compares_versions_over_its_own_activities_only', async () => {
    const { versions } = await second<ProgrammeVersions>('/versions');
    const comparison = await second<ProgrammeComparison>(`/versions/${version.id}/comparison`);

    expect(versions).toMatchObject([{ name: 'Tender programme', projectFinish: null }]);
    expect(comparison.activities.map((a) => a.code)).toEqual(['B10', 'B20']);
    expect([comparison.projectFinish, comparison.version.projectFinish]).toEqual([null, null]);
  });

  it('commits_for_itself_only_and_sees_and_scores_only_its_own', async () => {
    const own = await commit('secondMain', MINE, 'secondMain');
    const refused = [
      await commit('secondMain', THEIRS, 'secondMain'),
      await commit('secondMain', MINE, 'main'),
      await send(await signedIn('secondMain'), `${BASE}/commitments/${theirCommitment.id}/result`, {
        isDone: true,
      }),
      await (
        await signedIn('secondMain')
      ).csrf('DELETE', `${BASE}/commitments/${theirCommitment.id}`),
    ];

    const plan = await second<WeeklyPlan>('/weekly-plan');

    expect(own.statusCode, own.body).toBe(201);
    expect(refused.map((r) => r.statusCode)).toEqual([422, 422, 404, 404]);
    expect(plan.commitments.map((c) => c.code)).toEqual(['B10']);
    expect(plan.total.committed).toBe(1);
    expect(plan.contractors.map((c) => c.orgId)).toEqual([orgOf('secondMain')]);
  });

  it('gives_no_float_or_late_date_which_would_tell_of_the_work_of_others', async () => {
    const { activities } = await second<Programme>('');

    for (const activity of activities) {
      expect(activity).toMatchObject({
        lateStart: null,
        lateFinish: null,
        totalFloatDays: null,
        freeFloatDays: null,
      });
    }
    const whole = await read(await signedIn('consultant'));
    expect(whole.activities.every((a) => a.lateFinish !== null)).toBe(true);
  });

  it.each(['otherContractor', 'outsider'] as const)('is_not_there_for_the_%s', async (party) => {
    const response = await (await signedIn(party)).request('GET', BASE);

    expect(response.statusCode, response.body).toBe(404);
  });
});

/** Rows the application's own role reads in a scope: no filter but row security. */
async function codesSeen(partyOrgId: string | null) {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local role pm_app');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
              set_config('app.party_org_id', $3, true)`,
      [TENANT, PROJECT, partyOrgId ?? ''],
    );
    const column = async (text: string) =>
      (await client.query<{ value: string }>(text)).rows.map((row) => row.value);
    return {
      activities: await column('select code as value from programme_activity order by 1'),
      links: await column('select type as value from programme_link'),
      versions: await column('select code as value from programme_version_activity order by 1'),
      commitments: await column('select code as value from programme_commitment order by 1'),
    };
  } finally {
    await client.query('rollback');
    client.release();
  }
}

describe('row security of the programme, read with no filter', () => {
  it('admits_another_contractor_to_its_own_rows', async () => {
    const seen = await codesSeen(orgOf('secondMain'));

    expect(seen).toEqual({
      activities: ['B10', 'B20'],
      links: ['FS'],
      versions: ['B10', 'B20'],
      commitments: ['B10'],
    });
  });

  it.each(['main', 'consultant', 'developer'] as const)('admits_the_%s_to_all', async (party) => {
    const seen = await codesSeen(orgOf(party));

    expect(seen.activities).toEqual(['A10', 'B10', 'B20', 'C10']);
    expect(seen.links).toHaveLength(2);
    expect(seen.versions).toHaveLength(4);
    expect(seen.commitments).toEqual(['A10', 'B10']);
  });

  it.each([
    ['no_company', null],
    ['a_company_not_on_the_project', randomUUID()],
  ])('admits_%s_to_nothing', async (_, org) => {
    expect(await codesSeen(org)).toEqual({
      activities: [],
      links: [],
      versions: [],
      commitments: [],
    });
  });
});

/** A contractor that is no main contractor, holding a role the guard lets through. */
describe('an enabling contractor whose planner passes the guard', () => {
  const seat = (role: string) =>
    run(
      `update project_member_roles set role_key = $2
        where project_member_id in (select id from project_members where participant_id = $1)`,
      [people.otherContractor.participantId, role],
    );
  const OWN = randomUUID();
  beforeAll(async () => {
    const main = await signedIn('main');
    const { rowVersion, calendars } = await read(main);
    const added = activity(OWN, 'D10', calendars[0]?.id ?? '', {
      responsibleOrgId: orgOf('otherContractor'),
    });
    const change = await send(
      main,
      `${BASE}/changes`,
      { upsertActivities: [added] },
      { ifMatch: rowVersion },
    );
    expect(change.statusCode, change.body).toBe(200);
    await seat('planner');
  });
  afterAll(() => seat('project_manager'));

  it('is_never_taken_for_a_reader_of_the_whole_and_writes_for_nobody_else', async () => {
    const browser = await signedIn('otherContractor');
    const answers = [
      await commit('otherContractor', OWN, 'main'),
      await commit('otherContractor', OWN, 'secondMain'),
      await send(browser, `${BASE}/commitments/${theirCommitment.id}/result`, { isDone: true }),
      await browser.csrf('DELETE', `${BASE}/commitments/${theirCommitment.id}`),
      await browser.request('GET', BASE),
      await browser.request('GET', `${BASE}/weekly-plan`),
    ];

    for (const answer of answers) {
      expect([403, 404, 422], answer.body).toContain(answer.statusCode);
      expect(answer.body).not.toContain('SECRET');
    }
  });
});
