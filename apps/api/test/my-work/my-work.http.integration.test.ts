/**
 * What waits for a person, through the real application: the engine's work items, filtered by what
 * that person may open now, in the order to work them.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  BASE as PROJECT,
  browsers,
  call,
  COMMENT,
  decide,
  join,
  read as readSubmittal,
  sendNextRevision,
  type Person,
  run,
  sent,
  startWorld,
  stopWorld,
  users,
} from '../support/submittal-world.js';

beforeAll(startWorld);
afterAll(stopWorld);

const BASE = '/api/v1/me/work-items';

interface Item {
  readonly id: string;
  readonly projectId: string;
  readonly kind: string;
  readonly dueAt: string | null;
  readonly overdue: boolean;
  readonly record: {
    readonly id: string;
    readonly typeLabel: string;
    readonly reference: string;
    readonly deepLink: string;
  };
}
interface Page {
  readonly data: Item[];
  readonly page: { readonly nextCursor: string | null };
}
interface Counts {
  readonly open: { readonly count: number; readonly capped: boolean };
  readonly overdue: { readonly count: number; readonly capped: boolean };
}

const get = async <T>(who: Person, url: string): Promise<T> => {
  const response = await call(who, 'GET', url);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
};
const page = (who: Person, query = '') => get<Page>(who, `${BASE}${query}`);
const counts = (who: Person) => get<Counts>(who, `${BASE}/counts`);
const itemFor = async (who: Person, submittalId: string) =>
  (await page(who, '?limit=100')).data.find((item) => item.record.id === submittalId);

/** A step's own date, set here to order what the chain would date alike. */
const dueAt = (submittalId: string, at: string | null) =>
  run('update work_item set due_at = $2 where record_id = $1', [submittalId, at]);

/** Every test starts with nothing waiting: neither a step nor a record sent back. */
const clearAll = async () => {
  await run(`update work_item set status = 'cancelled', closed_at = now() where status = 'open'`);
  await run(
    `update submittal_revisions set state = 'approved' where state in ('returned', 'rejected')`,
  );
};

describe('what waits for a person', () => {
  it('names the record and the step, and reaches only those who hold it', async () => {
    await clearAll();
    const id = await sent();

    const item = await itemFor('checker', id);
    expect(item).toMatchObject({
      projectId: IDS.projectA1,
      kind: 'contractorCheck',
      dueAt: null,
      overdue: false,
      record: {
        typeLabel: 'Submittal',
        deepLink: `/projects/${IDS.projectA1}/document-control/submittals/${id}`,
      },
    });
    expect((await counts('checker')).open).toEqual({ count: 1, capped: false });
    for (const who of ['engineer', 'resident', 'mechanical', 'rival', 'developer'] as const) {
      expect((await page(who)).data, who).toEqual([]);
      expect((await counts(who)).open.count, who).toBe(0);
    }
  });

  it('moves to the next reviewer with the decision', async () => {
    await clearAll();
    const id = await sent();

    await decide('checker', id, { outcome: 'approved' });

    expect(await itemFor('checker', id)).toBeUndefined();
    expect(await itemFor('resident', id)).toBeDefined();
  });

  it('speaks the language the screen asks for', async () => {
    await clearAll();
    const id = await sent();

    const found = (await page('checker', '?language=ar')).data.find((i) => i.record.id === id);

    expect(found?.record.typeLabel).toBe('تقديم');
  });

  it('neither lists nor counts a record the reader can no longer open', async () => {
    await clearAll();
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    const trades = (disciplines: 'all' | readonly string[]) =>
      run(
        `update project_member_roles r set abac_conditions = $2 from project_members m
          where r.project_member_id = m.id and m.user_id = $1`,
        [users.get('resident'), JSON.stringify({ disciplines, locations: 'all' })],
      );
    expect((await counts('resident')).open.count).toBe(1);

    await trades(['MEP']);
    try {
      expect((await page('resident')).data).toEqual([]);
      expect((await counts('resident')).open).toEqual({ count: 0, capped: false });
    } finally {
      await trades('all');
    }
  });

  it('refuses a person whose membership of the company has ended', async () => {
    await clearAll();
    await sent();
    const membership = (status: string) =>
      run('update memberships set status = $2 where user_id = $1', [users.get('checker'), status]);

    await membership('inactive');
    try {
      const response = await call('checker', 'GET', BASE);
      expect([401, 403]).toContain(response.statusCode);
      expect(response.body).not.toContain('contractorCheck');
    } finally {
      await membership('active');
      await browsers.get('checker')?.signIn('checker');
    }
  });

  it('puts what is overdue first, then by due date, and what has none last', async () => {
    await clearAll();
    const [none, later, late] = [await sent(), await sent(), await sent()];
    await dueAt(later, '2099-01-01T00:00:00Z');
    await dueAt(late, '2000-01-01T00:00:00Z');

    const all = await page('checker');

    expect(all.data.map((item) => item.record.id)).toEqual([late, later, none]);
    expect(all.data.map((item) => item.overdue)).toEqual([true, false, false]);
    expect((await counts('checker')).overdue).toEqual({ count: 1, capped: false });
    const only = await page('checker', '?filter[overdue]=true');
    expect(only.data.map((item) => item.record.id)).toEqual([late]);
    const before = await page('checker', '?filter[dueAt.lte]=2050-01-01T00:00:00Z');
    expect(before.data.map((item) => item.record.id)).toEqual([late]);
  });

  it('pages by a signed cursor without missing or repeating one', async () => {
    await clearAll();
    const ids = [await sent(), await sent(), await sent()];
    await dueAt(ids[1] ?? '', '2030-01-01T00:00:00.000001Z');
    await dueAt(ids[0] ?? '', '2030-01-01T00:00:00.000002Z');

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const next: Page = await page('checker', `?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...next.data.map((item) => item.record.id));
      cursor = next.page.nextCursor;
    } while (cursor !== null && seen.length < 9);

    expect(seen).toEqual([ids[1], ids[0], ids[2]]);
  });

  it('refuses a cursor that is forged, another person’s or for other filters', async () => {
    await clearAll();
    await sent();
    await sent();
    const cursor = (await page('checker', '?limit=1')).page.nextCursor ?? '';
    expect(cursor).not.toBe('');

    for (const [who, query] of [
      ['checker', `?cursor=${cursor}x`],
      ['checker', `?cursor=${cursor}&filter[overdue]=true`],
      ['resident', `?cursor=${cursor}`],
    ] as const) {
      const response = await call(who, 'GET', `${BASE}${query}`);
      expect(response.statusCode, query).toBe(400);
      expect(response.body).toContain('CURSOR_INVALID');
    }
  });

  it('narrows by project and by kind of record, and tells nothing of one that is hidden', async () => {
    await clearAll();
    const id = await sent();
    const ids = async (query: string) =>
      (await page('checker', query)).data.map((item) => item.record.id);

    expect(await ids(`?filter[project]=${IDS.projectA1}`)).toEqual([id]);
    expect(await ids(`?filter[project]=${randomUUID()}`)).toEqual([]);
    expect(await ids('?filter[recordType]=submittal')).toEqual([id]);
    expect(await ids('?filter[recordType]=rfi')).toEqual([]);
  });

  it.each(['?limit=101', '?userId=x', '?filter[overdue]=yes', '?filter[project]=nope'])(
    'refuses %s',
    async (query) => {
      expect((await call('checker', 'GET', `${BASE}${query}`)).statusCode).toBe(400);
    },
  );
});

/** The day `days` from today in the UAE, moved on from a weekend: no decision names a day off. */
const dayIn = (days: number) => {
  const day = new Date(Date.now() + 4 * 3_600_000 + days * 86_400_000);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
};
/** The last moment of that day in the UAE, as every due instant is written. */
const endOfDayIn = (days: number) => `${dayIn(days)}T19:59:59.000000Z`;

/** A submittal the consultant has answered with C or D. */
async function sentBack(
  outcome: 'revise_and_resubmit' | 'rejected',
  resubmissionDueOn?: string,
): Promise<string> {
  const id = await sent();
  await decide('checker', id, { outcome: 'approved' });
  const date = resubmissionDueOn === undefined ? {} : { resubmissionDueOn };
  await decide('resident', id, { outcome, comment: COMMENT, ...date });
  return id;
}

/** A date no decision could give now: passed, or none, as on a row from before there was one. */
async function redate(submittalId: string, day: string | null): Promise<void> {
  const trigger = (state: 'disable' | 'enable') =>
    run(`alter table submittal_revisions ${state} trigger submittal_resubmission_due_is_kept`);
  await trigger('disable');
  try {
    await run('update submittal_revisions set resubmission_due_on = $2 where submittal_id = $1', [
      submittalId,
      day,
    ]);
  } finally {
    await trigger('enable');
  }
}

/** Gives a sent revision another trade, which no request may do once it is sent. */
async function moveToTrade(submittalId: string, trade: string): Promise<void> {
  const triggers = (state: 'disable' | 'enable') =>
    run(`alter table submittal_revisions ${state} trigger user`);
  await triggers('disable');
  try {
    await run('update submittal_revisions set discipline_code = $2 where submittal_id = $1', [
      submittalId,
      trade,
    ]);
  } finally {
    await triggers('enable');
  }
}

async function command(who: Person, id: string, name: 'withdraw' | 'recall'): Promise<void> {
  const { rowVersion } = await readSubmittal(who, id);
  const response = await call(who, 'POST', `${PROJECT}/submittals/${id}/${name}`, {
    version: rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

const waiting = async (who: Person) =>
  (await page(who, '?limit=100')).data.map(({ kind, record }) => [kind, record.id]);

describe('a submittal sent back', () => {
  beforeAll(() => join('manager'));

  it('waits for those of the submitting company who may resubmit, and for nobody else', async () => {
    await clearAll();
    const id = await sentBack('revise_and_resubmit');

    for (const who of ['engineer', 'checker', 'manager'] as const) {
      expect(await waiting(who), who).toEqual([['resubmitReturned', id]]);
      expect((await counts(who)).open.count, who).toBe(1);
    }
    expect(await itemFor('engineer', id)).toMatchObject({
      projectId: IDS.projectA1,
      dueAt: endOfDayIn(7),
      overdue: false,
      record: {
        typeLabel: 'Submittal',
        deepLink: `/projects/${IDS.projectA1}/document-control/submittals/${id}`,
      },
    });
    for (const who of ['resident', 'mechanical', 'rival', 'developer'] as const) {
      expect(await waiting(who), who).toEqual([]);
      expect((await counts(who)).open.count, who).toBe(0);
    }
  });

  it('says whether it was rejected, and also when the contractor’s own check sent it back', async () => {
    await clearAll();
    const rejected = await sentBack('rejected');
    const checked = await sent();
    await decide('checker', checked, { outcome: 'revise_and_resubmit', comment: COMMENT });

    expect((await waiting('engineer')).sort()).toEqual(
      [
        ['resubmitRejected', rejected],
        ['resubmitReturned', checked],
      ].sort(),
    );
  });

  it('stays while the next revision is a draft and leaves once that is sent', async () => {
    await clearAll();
    const id = await sentBack('revise_and_resubmit');
    const { rowVersion } = await readSubmittal('engineer', id);
    const started = await call('engineer', 'POST', `${PROJECT}/submittals/${id}/revisions`, {
      version: rowVersion,
    });
    expect(started.statusCode, started.body).toBe(201);
    expect(await waiting('engineer')).toEqual([['resubmitReturned', id]]);

    const another = await sentBack('revise_and_resubmit');
    await sendNextRevision(another);

    expect(await waiting('engineer')).toEqual([['resubmitReturned', id]]);
    expect(await waiting('checker')).toContainEqual(['contractorCheck', another]);
  });

  it('leaves once it is withdrawn', async () => {
    await clearAll();
    const id = await sentBack('revise_and_resubmit');

    await command('manager', id, 'withdraw');

    expect(await waiting('engineer')).toEqual([]);
    expect((await counts('engineer')).open.count).toBe(0);
  });

  it('is not shown to someone whose trade it no longer is', async () => {
    await clearAll();
    await sentBack('revise_and_resubmit');
    const trades = (disciplines: 'all' | readonly string[]) =>
      run(
        `update project_member_roles r set abac_conditions = $2 from project_members m
          where r.project_member_id = m.id and m.user_id = $1`,
        [users.get('engineer'), JSON.stringify({ disciplines, locations: 'all' })],
      );

    await trades(['MEP']);
    try {
      expect(await waiting('engineer')).toEqual([]);
      expect((await counts('engineer')).open.count).toBe(0);
    } finally {
      await trades('all');
    }
  });

  it('takes its place by the date to send it again, and is overdue once that passes', async () => {
    await clearAll();
    const none = await sentBack('revise_and_resubmit');
    const later = await sentBack('revise_and_resubmit', dayIn(20));
    const late = await sentBack('rejected');
    await redate(none, null);
    await redate(late, dayIn(-4));

    const all = await page('engineer');

    expect(all.data.map((item) => [item.record.id, item.dueAt, item.overdue])).toEqual([
      [late, endOfDayIn(-4), true],
      [later, endOfDayIn(20), false],
      [none, null, false],
    ]);
    expect((await counts('engineer')).overdue).toEqual({ count: 1, capped: false });
    const only = await page('engineer', '?filter[overdue]=true');
    expect(only.data.map((item) => item.record.id)).toEqual([late]);
    const until = async (at: string) =>
      (await page('engineer', `?filter[dueAt.lte]=${at}`)).data.map((item) => item.record.id);
    expect(await until(`${dayIn(20)}T19:59:59Z`)).toEqual([late, later]);
    expect(await until(`${dayIn(20)}T19:59:58Z`)).toEqual([late]);
  });

  it('does not let another trade’s returns take the reader’s places', async () => {
    await clearAll();
    const theirs = await sentBack('revise_and_resubmit', dayIn(3));
    const mine = await sentBack('revise_and_resubmit', dayIn(9));
    await moveToTrade(theirs, 'MEP');
    const trades = (disciplines: 'all' | readonly string[]) =>
      run(
        `update project_member_roles r set abac_conditions = $2 from project_members m
          where r.project_member_id = m.id and m.user_id = $1`,
        [users.get('engineer'), JSON.stringify({ disciplines, locations: 'all' })],
      );

    await trades(['ARC']);
    try {
      const first = await page('engineer', '?limit=1');

      expect(first.data.map((item) => item.record.id)).toEqual([mine]);
      expect(first.page.nextCursor).toBeNull();
    } finally {
      await trades('all');
    }
  });

  it('is paged together with the steps, without missing or repeating one', async () => {
    await clearAll();
    // Two that share a day with each other and with a step, one later, one with no date at all.
    const sameDay = [
      await sentBack('revise_and_resubmit', dayIn(7)),
      await sentBack('rejected', dayIn(7)),
    ];
    const later = await sentBack('revise_and_resubmit', dayIn(13));
    const none = await sentBack('revise_and_resubmit');
    await redate(none, null);
    const inCheck = [await sent(), await sent(), await sent()];
    await dueAt(inCheck[0] ?? '', endOfDayIn(7));
    await dueAt(inCheck[1] ?? '', endOfDayIn(10));
    const whole = (await page('checker', '?limit=100')).data.map((item) => item.record.id);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const next: Page = await page('checker', `?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...next.data.map((item) => item.record.id));
      cursor = next.page.nextCursor;
    } while (cursor !== null && seen.length < 20);

    expect(seen).toEqual(whole);
    expect([...seen.slice(0, 3)].sort()).toEqual([...sameDay, inCheck[0]].sort());
    expect(seen.slice(3, 5)).toEqual([inCheck[1], later]);
    expect(seen.slice(5).sort()).toEqual([none, inCheck[2]].sort());
  });

  it('is still shown to a suspended company, which can read it and change nothing', async () => {
    await clearAll();
    const id = await sentBack('revise_and_resubmit');
    const standing = (status: string) =>
      run('update participants set status = $2 where project_id = $1 and organisation_id = $3', [
        IDS.projectA1,
        status,
        IDS.contractor,
      ]);

    await standing('suspended');
    try {
      expect(await waiting('engineer')).toEqual([['resubmitReturned', id]]);
      expect((await counts('engineer')).open.count).toBe(1);
      const { rowVersion } = await readSubmittal('engineer', id);
      const refused = await call('engineer', 'POST', `${PROJECT}/submittals/${id}/revisions`, {
        version: rowVersion,
      });
      expect(refused.statusCode, refused.body).toBe(403);
    } finally {
      await standing('active');
    }
  });
});

describe('the date a review is due', () => {
  it('dates the consultant’s step by the day fixed when it was sent', async () => {
    await clearAll();
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });

    expect(await itemFor('resident', id)).toMatchObject({
      kind: 'consultantReview',
      dueAt: endOfDayIn(14),
      overdue: false,
    });
    const until = async (at: string) =>
      (await page('resident', `?filter[dueAt.lte]=${at}`)).data.map((item) => item.record.id);
    expect(await until(endOfDayIn(14).replace('.000000Z', 'Z'))).toEqual([id]);
    expect(await until(endOfDayIn(13).replace('.000000Z', 'Z'))).toEqual([]);
  });
});

describe('a step that no longer waits', () => {
  it('leaves the reviewer’s list with a recall', async () => {
    await clearAll();
    const id = await sent();
    expect(await waiting('checker')).toEqual([['contractorCheck', id]]);

    await command('engineer', id, 'recall');

    expect(await waiting('checker')).toEqual([]);
    expect((await counts('checker')).open.count).toBe(0);
  });

  it('leaves the reviewer’s list with a withdrawal during the review', async () => {
    await clearAll();
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    expect(await waiting('resident')).toEqual([['consultantReview', id]]);

    await command('manager', id, 'withdraw');

    expect(await waiting('resident')).toEqual([]);
    expect(await waiting('engineer')).toEqual([]);
  });

  it('moves to whoever holds the role when it is reassigned', async () => {
    await clearAll();
    await join('controller');
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    const step = (await readSubmittal('resident', id)).reviewSteps.find((s) => s.status === 'open');
    const membership = (deleted: string) =>
      run(`update project_members set deleted_at = ${deleted} where user_id = $1`, [
        users.get('resident'),
      ]);
    await membership('now()');
    await join('successor');
    try {
      const done = await call(
        'controller',
        'POST',
        `${PROJECT}/workflow/steps/${step?.stepId ?? ''}/reassign`,
        {
          body: { reason: 'The reviewer has left the company.' },
          version: step?.rowVersion ?? 0,
        },
      );
      expect(done.statusCode, done.body).toBe(200);

      expect(await waiting('successor')).toEqual([['consultantReview', id]]);
    } finally {
      await membership('null');
    }
    expect(await waiting('resident')).toEqual([]);
  });
});
