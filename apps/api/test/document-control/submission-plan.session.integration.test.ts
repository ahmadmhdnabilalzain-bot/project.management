/** The submission schedule (design M23 section 3.1), in real sessions. */
import type { ProblemDetails, SubmissionPlan, SubmissionPlanItem } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { seedSection, issue } from './requirements.fixture.js';
import {
  call,
  decided,
  fixture,
  join,
  OTHER_CONTRACTOR,
  type Person,
  run,
  sentForReview,
  startStory,
  stopStory,
} from './submittal-story.fixture.js';

const PLAN = '/submission-plan';
const DAY_MS = 86_400_000;
/** A day from today in the UAE, which the service reads too. */
const day = (offset: number) =>
  new Date(Date.now() + 4 * 3_600_000 + offset * DAY_MS).toISOString().slice(0, 10);

let systemId = '';

beforeAll(async () => {
  await startStory();
  await seedSection();
  await join('designLead');
  systemId = (await issue(85)).systemId;
}, 300_000);
afterAll(stopStory);

let titles = 0;
function row(more: object = {}) {
  titles += 1;
  return {
    kind: 'mas',
    titleEn: `Sounders ${String(titles)}`,
    titleAr: 'صفارات الإنذار',
    plannedSubmitDate: day(30),
    ...more,
  };
}
async function planned(more: object = {}, who: Person = 'checker'): Promise<SubmissionPlanItem> {
  const answer = await call(who, 'POST', PLAN, { body: row(more) });
  expect(answer.statusCode, answer.body).toBe(201);
  return answer.json<SubmissionPlanItem>();
}
async function listed(who: Person): Promise<SubmissionPlan> {
  const answer = await call(who, 'GET', PLAN);
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<SubmissionPlan>();
}
const rowOf = async (who: Person, id: string) =>
  (await listed(who)).data.find((item) => item.id === id);
const save = (item: SubmissionPlanItem, change: object, who: Person = 'checker') =>
  call(who, 'PUT', `${PLAN}/${item.id}`, {
    body: {
      kind: item.kind,
      titleEn: item.titleEn,
      titleAr: item.titleAr,
      systemId: item.systemId,
      subcontractorOrgId: item.subcontractorOrgId,
      plannedSubmitDate: item.plannedSubmitDate,
      reviewDays: item.reviewDays,
      leadTimeDays: item.leadTimeDays,
      requiredOnSiteDate: item.requiredOnSiteDate,
      submittalId: item.submittalId,
      ...change,
    },
    version: item.rowVersion,
  });
const withdraw = (item: SubmissionPlanItem, who: Person = 'checker') =>
  call(who, 'POST', `${PLAN}/${item.id}/withdraw`, { version: item.rowVersion });
const code = (answer: Awaited<ReturnType<typeof call>>) => answer.json<ProblemDetails>().code;

describe('a planned submission', () => {
  it('is written by the contractor and read with its latest date by consultant and client', async () => {
    const item = await planned({
      systemId,
      requiredOnSiteDate: day(100),
      leadTimeDays: 50,
    });

    expect(item).toMatchObject({
      reviewDays: 14,
      latestSubmitDate: day(22),
      plannedTooLate: true,
      progress: null,
      systemCode: 'FA-1',
      status: 'planned',
      mayEdit: true,
    });
    for (const who of ['resident', 'developer'] as const) {
      expect(await rowOf(who, item.id), who).toMatchObject({
        responsibleOrgId: IDS.contractor,
        mayEdit: false,
      });
      expect((await listed(who)).mayAdd, who).toBe(false);
    }
  });

  it('offers the contractor, and no one else, the systems and subcontractors to name', async () => {
    const choices = await call('checker', 'GET', `${PLAN}/choices`);

    expect(choices.json(), choices.body).toMatchObject({
      systems: [{ id: systemId, code: 'FA-1' }],
    });
    for (const who of ['resident', 'developer'] as const) {
      expect((await call(who, 'GET', `${PLAN}/choices`)).statusCode, who).toBe(403);
    }
  });

  it('says when it is due soon and when it is late', async () => {
    const soon = await planned({ plannedSubmitDate: day(7) });
    const late = await planned({ plannedSubmitDate: day(-1), kind: 'method_statement' });

    expect(soon.progress).toBe('due_soon');
    expect(late).toMatchObject({ progress: 'late', reviewDays: 7 });
  });

  it('is not written by the consultant, the client or a person without the permission', async () => {
    const item = await planned();

    for (const who of ['resident', 'developer', 'engineer'] as const) {
      expect((await call(who, 'POST', PLAN, { body: row() })).statusCode, who).toBe(403);
      expect((await save(item, { leadTimeDays: 1 }, who)).statusCode, who).toBe(403);
      expect((await withdraw(item, who)).statusCode, who).toBe(403);
    }
  });

  it('is of its contractor alone: another neither reads nor changes it', async () => {
    const item = await planned();

    expect(await rowOf('stranger', item.id)).toBeUndefined();
    expect((await save(item, { leadTimeDays: 1 }, 'stranger')).statusCode).toBe(404);
    expect((await withdraw(item, 'stranger')).statusCode).toBe(404);
  });

  it('cannot be written for another company, also in the database', async () => {
    const item = await planned();

    const changed = await fixture.asParty(OTHER_CONTRACTOR, (tx) =>
      tx.execute(`update submission_plan_items set lead_time_days = 9 where id = '${item.id}'`),
    );

    expect(changed.rowCount).toBe(0);
    const { rows } = await run('select lead_time_days from submission_plan_items where id = $1', [
      item.id,
    ]);
    expect(rows).toEqual([{ lead_time_days: 0 }]);
  });

  it('is planned once, until it is withdrawn', async () => {
    const item = await planned();
    const again = { body: row({ titleEn: item.titleEn }) };

    const twice = await call('checker', 'POST', PLAN, again);
    const gone = await withdraw(item);
    const replanned = await call('checker', 'POST', PLAN, again);

    expect(twice.statusCode).toBe(409);
    expect(gone.json()).toMatchObject({ status: 'withdrawn', mayEdit: false, progress: null });
    expect(replanned.statusCode, replanned.body).toBe(201);
    expect((await save(gone.json(), { leadTimeDays: 1 })).statusCode).toBe(409);
  });

  it('is changed only on the version that was read', async () => {
    const item = await planned();
    const first = await save(item, { leadTimeDays: 3 });

    const stale = await save(item, { leadTimeDays: 4 });
    const blind = await call('checker', 'POST', `${PLAN}/${item.id}/withdraw`);

    expect(first.json()).toMatchObject({ leadTimeDays: 3, rowVersion: item.rowVersion + 1 });
    expect(stale.statusCode).toBe(409);
    expect(blind.statusCode).toBe(428);
  });

  it.each([
    ['a system the project has not', { systemId: IDS.projectA1 }],
    ['a subcontractor that is none', { subcontractorOrgId: IDS.consultant }],
  ])('refuses %s', async (_name, more) => {
    const answer = await call('checker', 'POST', PLAN, { body: row(more) });

    expect(answer.statusCode, answer.body).toBe(422);
    expect(code(answer)).toBe('REFERENCE_INVALID');
  });

  it('is submitted once its submittal reaches the reviewer, and to everybody alike', async () => {
    const item = await planned({ plannedSubmitDate: day(-3) });
    const submittalId = await sentForReview();
    const linked = await save(item, { submittalId });
    expect(linked.statusCode, linked.body).toBe(200);

    // With the contractor's own check: not yet submitted, and nothing is claimed by those who
    // cannot see it.
    expect(await rowOf('checker', item.id)).toMatchObject({ progress: 'late' });
    expect(await rowOf('resident', item.id)).toMatchObject({ progress: null });
    await decided('checker', submittalId, { outcome: 'approved' });

    for (const who of ['checker', 'resident', 'developer'] as const) {
      expect(await rowOf(who, item.id), who).toMatchObject({ progress: 'submitted' });
    }
  });

  it('is not carried out by a submittal of another kind', async () => {
    const item = await planned({ kind: 'shop_drawing' });
    const submittalId = await sentForReview();

    const answer = await save(item, { submittalId });

    expect(answer.statusCode, answer.body).toBe(422);
    expect(code(answer)).toBe('REFERENCE_INVALID');
  });
});

describe('a schedule loaded from a file', () => {
  const HEADER = 'kind,title_en,title_ar,system_code,planned_submit_date,lead_time_days';
  const load = (...lines: string[]) =>
    call('checker', 'POST', `${PLAN}/import`, { body: { csv: [HEADER, ...lines].join('\n') } });
  const count = async () => (await listed('checker')).data.length;

  it('adds every line, and finds the system it names', async () => {
    const before = await count();

    const answer = await load(
      `mas,Loaded detectors,كواشف,fa-1,${day(40)},5`,
      `rams,Loaded lifting plan,خطة الرفع,,${day(41)},`,
    );

    expect(answer.json(), answer.body).toEqual({ added: 2, ignoredColumns: [] });
    expect(await count()).toBe(before + 2);
    expect((await listed('checker')).data).toContainEqual(
      expect.objectContaining({ titleEn: 'Loaded detectors', systemId, leadTimeDays: 5 }),
    );
  });

  it.each([
    ['an unknown system', `mas,Never A,أ,XX-9,${day(40)},`, 400],
    ['a wrong date', 'mas,Never B,ب,,tomorrow,', 400],
    ['money in a title', `mas,Cable AED 500,ج,,${day(40)},`, 422],
    ['a title twice', `mas,Never C,ج,,${day(40)},\nmas,Never C,ج,,${day(40)},`, 409],
  ])('adds nothing when a line has %s', async (_name, bad, status) => {
    const before = await count();

    const answer = await load(`mas,Never loaded,لا,,${day(40)},`, bad);

    expect(answer.statusCode, answer.body).toBe(status);
    expect(await count()).toBe(before);
  });
});
