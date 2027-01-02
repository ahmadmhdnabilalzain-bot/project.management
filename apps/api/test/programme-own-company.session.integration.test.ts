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

/** One statement as the application's role, in a company's scope, then rolled back. */
async function attempt(partyOrgId: string | null, text: string) {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local role pm_app');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
              set_config('app.party_org_id', $3, true)`,
      [TENANT, PROJECT, partyOrgId ?? ''],
    );
    return (await client.query(text)).rowCount ?? 0;
  } catch (error) {
    return (error as { code: string }).code;
  } finally {
    await client.query('rollback');
    client.release();
  }
}

const REFUSED = '42501';
const copyOf = (table: string, change: string, where = 'true') =>
  `insert into ${table} select (jsonb_populate_record(t, ${change})).* from ${table} t
    where ${where} limit 1`;
const NEW_ID = `jsonb_build_object('id', gen_random_uuid(), 'code', 'X1')`;
const owner = (orgId: string) => `update programme set owner_org_id = '${orgId}'`;

describe('row security of the programme, written past the application', () => {
  const OWN_ACTIVITY = `code = 'B10'`;

  it('lets_no_other_contractor_make_itself_the_owner_or_change_the_programme', async () => {
    const other = orgOf('secondMain');

    expect(await attempt(other, owner(other))).toBe(REFUSED);
    expect(await attempt(other, `update programme set project_start = '2027-02-01'`)).toBe(REFUSED);
    expect(await attempt(orgOf('otherContractor'), owner(orgOf('otherContractor')))).toBe(REFUSED);
    expect(await attempt(null, owner(other))).toBe(REFUSED);
  });

  it('lets_the_owner_write_the_programme_and_no_party_that_only_reads_it', async () => {
    const touch = `update programme set row_version = row_version`;

    expect(await attempt(orgOf('main'), touch)).toBe(1);
    for (const party of ['developer', 'consultant'] as const) {
      expect(await attempt(orgOf(party), touch)).toBe(REFUSED);
      expect(await attempt(orgOf(party), `update programme set project_start = '2027-02-01'`)).toBe(
        REFUSED,
      );
    }
  });

  it('lets_a_main_contractor_take_over_only_once_the_owner_is_none', async () => {
    const left = (value: string | null) =>
      run(`update participants set deleted_at = $2 where id = $1`, [
        people.main.participantId,
        value,
      ]);
    await left('2027-01-01T00:00:00Z');
    try {
      const other = orgOf('secondMain');
      expect(await attempt(other, owner(other))).toBe(1);
      expect(await attempt(other, owner(orgOf('otherContractor')))).toBe(REFUSED);
    } finally {
      await left(null);
    }
  });

  it('lets_no_party_that_only_reads_the_whole_change_the_owner', async () => {
    expect(await attempt(orgOf('developer'), owner(orgOf('secondMain')))).toBe(REFUSED);
    expect(await attempt(orgOf('consultant'), owner(orgOf('secondMain')))).toBe(REFUSED);
  });

  it('lets_a_change_of_owner_change_nothing_else_and_only_by_who_may', async () => {
    const left = (value: string | null) =>
      run(`update participants set deleted_at = $2 where id = $1`, [
        people.main.participantId,
        value,
      ]);
    await left('2027-01-01T00:00:00Z');
    try {
      const other = orgOf('secondMain');
      expect(await attempt(orgOf('developer'), owner(other))).toBe(1);
      expect(await attempt(orgOf('consultant'), owner(other))).toBe(REFUSED);
      expect(await attempt(orgOf('otherContractor'), owner(other))).toBe(REFUSED);
      expect(await attempt(other, `${owner(other)}, project_start = '2027-02-01'`)).toBe(REFUSED);
    } finally {
      await left(null);
    }
  });

  it('lets_only_a_main_contractor_start_a_programme_and_in_its_own_name', async () => {
    const start = (orgId: string) =>
      `delete from programme_commitment where false;
       insert into programme (tenant_id, project_id, owner_org_id, project_start, created_by)
       values ('${TENANT}', '${PROJECT}', '${orgId}', '2027-01-04', '${people.main.userId}')`;
    const refused = async (company: string, owner_: string) => {
      expect(await attempt(orgOf(company as 'main'), start(owner_))).toBe(REFUSED);
    };

    await refused('secondMain', orgOf('main'));
    await refused('consultant', orgOf('consultant'));
    await refused('otherContractor', orgOf('otherContractor'));
  });

  it('lets_only_the_owner_write_the_calendars_of_the_programme', async () => {
    const add = copyOf('calendar', `jsonb_build_object('id', gen_random_uuid())`);
    const change = `update calendar set name = name where kind = 'schedule'`;

    expect(await attempt(orgOf('secondMain'), add)).toBe(REFUSED);
    expect(await attempt(orgOf('secondMain'), change)).toBe(0);
    expect(await attempt(orgOf('secondMain'), `delete from calendar`)).toBe(0);
    expect(await attempt(orgOf('main'), add)).toBe(1);
    expect(await attempt(orgOf('main'), change)).toBeGreaterThan(0);
  });

  it.each([
    ['programme_activity', NEW_ID, OWN_ACTIVITY],
    [
      'programme_version_activity',
      `jsonb_build_object('activity_id', gen_random_uuid())`,
      OWN_ACTIVITY,
    ],
    ['programme_link', `jsonb_build_object('type', 'SS')`, 'true'],
    ['programme_version', `jsonb_build_object('id', gen_random_uuid(), 'number', 99)`, 'true'],
  ])('takes_no_new_row_of_%s_from_another_contractor', async (table, change, where) => {
    const copy = copyOf(table, change, where);

    expect(await attempt(orgOf('secondMain'), copy)).toBe(REFUSED);
    expect(await attempt(orgOf('main'), copy)).toBe(1);
  });
  it.each([
    `update programme_activity set name_en = name_en where code = 'B10'`,
    `delete from programme_activity where code = 'B20'`,
    `update programme_link set lag_days = lag_days`,
    `delete from programme_link`,
  ])('lets_another_contractor_change_nothing_by_%s', async (statement) => {
    expect(await attempt(orgOf('secondMain'), statement)).toBe(0);
    expect(await attempt(orgOf('main'), statement.split(' where ')[0] ?? '')).toBeGreaterThan(0);
  });

  it('lets_a_company_change_its_own_commitments_and_no_other', async () => {
    const mark = (code: string) =>
      `update programme_commitment set is_done = is_done where code = '${code}'`;

    expect(await attempt(orgOf('secondMain'), mark('B10'))).toBe(1);
    expect(await attempt(orgOf('secondMain'), mark('A10'))).toBe(0);
  });

  it.each([
    ['left_the_project', `status = 'removed'`, `status = 'active'`],
    ['has_a_deleted_row', 'deleted_at = now()', 'deleted_at = null'],
  ])('shows_a_consultant_that_%s_only_its_own_rows', async (_, gone, back) => {
    const party = (change: string) =>
      run(`update participants set ${change} where id = $1`, [people.consultant.participantId]);
    await party(gone);
    try {
      expect((await codesSeen(orgOf('consultant'))).activities).toEqual([]);
    } finally {
      await party(back);
    }
  });
});

describe('a commitment the owner recorded for another contractor', () => {
  let recorded: Commitment;
  beforeAll(async () => {
    const made = await commit('main', MINE_AFTER, 'secondMain');
    expect(made.statusCode, made.body).toBe(201);
    recorded = made.json<Commitment>();
  });

  const answer = async (id: string) =>
    send(await signedIn('secondMain'), `${BASE}/commitments/${id}/result`, { isDone: true });
  const remove = async (party: Party, id: string) =>
    (await signedIn(party)).csrf('DELETE', `${BASE}/commitments/${id}`);
  const removable = async () => {
    const plan = await second<WeeklyPlan>('/weekly-plan');
    return Object.fromEntries(plan.commitments.map((c) => [c.code, c.isRemovable]));
  };

  it('is_marked_as_not_for_it_to_remove_unlike_its_own', async () => {
    expect(await removable()).toEqual({ B10: true, B20: false });
  });

  it('is_not_removed_by_it_through_the_application_or_past_it', async () => {
    const response = await remove('secondMain', recorded.id);

    expect(response.statusCode, response.body).toBe(403);
    const past = `delete from programme_commitment where id = '${recorded.id}'`;
    expect(await attempt(orgOf('secondMain'), past)).toBe(0);
    expect(await attempt(orgOf('main'), past)).toBe(1);
  });

  it('cannot_be_recorded_in_the_name_of_the_owner_past_the_application', async () => {
    const forged = `insert into programme_commitment
      (tenant_id, project_id, id, week_start, activity_id, code, name_en, company_org_id,
       created_by, recorded_by_org_id)
      select tenant_id, project_id, gen_random_uuid(), week_start + 7, activity_id, code,
        name_en, company_org_id, created_by, '${orgOf('main')}'
      from programme_commitment where id = '${recorded.id}'`;

    expect(await attempt(orgOf('secondMain'), forged)).toBe(REFUSED);
  });

  it('is_answered_by_it', async () => {
    const response = await answer(recorded.id);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<Commitment>()).toMatchObject({ isDone: true, isRemovable: false });
  });

  it('takes_no_commitment_answer_or_removal_from_it_while_suspended', async () => {
    const own = (await second<WeeklyPlan>('/weekly-plan')).commitments.find((c) => c.isRemovable);
    const set = (status: string) =>
      run(`update participants set status = $2 where id = $1`, [
        people.secondMain.participantId,
        status,
      ]);
    await set('suspended');
    try {
      const refused = [
        await commit('secondMain', MINE_AFTER, 'secondMain'),
        await answer(own?.id ?? ''),
        await remove('secondMain', own?.id ?? ''),
      ];

      expect(refused.map((r) => r.statusCode)).toEqual([403, 403, 403]);
    } finally {
      await set('active');
    }
    expect(await removable()).toEqual({ B10: true, B20: false });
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
