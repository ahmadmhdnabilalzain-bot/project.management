/**
 * The register widgets and the approval queue through real sessions. The oracle of a figure is the
 * caller's own register: a card never counts a record that party could not open there.
 */
import type {
  RegisterWidget,
  RfiDetail,
  RfiResponse,
  SubmittalResponse,
  WidgetData,
  WorkListWidget,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from './grants/grants-fixture.js';
import {
  BASE,
  call,
  decide,
  deliver,
  join,
  run,
  sent,
  startWorld,
  stopWorld,
  type Person,
} from './support/submittal-world.js';

/**
 * Client, consultant, the contractor's three, a second contractor with nothing here, and an
 * engineer of the consultant limited to MEP, whom only the view rule keeps from these records.
 */
const PARTIES = [
  'developer',
  'resident',
  'engineer',
  'checker',
  'manager',
  'rivalManager',
  'mechanical',
] as const;

const ids = { atCheck: '', atConsultant: '', returned: '', approved: '', late: '', open: '' };

async function drafted(subject: string): Promise<RfiDetail> {
  const draft = await call('engineer', 'POST', `${BASE}/rfis`, {
    body: {
      subject,
      question: 'Which height governs?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(draft.statusCode, draft.body).toBe(201);
  return draft.json<RfiDetail>();
}

async function asked(subject: string): Promise<string> {
  const { id, rowVersion } = await drafted(subject);
  const issued = await call('engineer', 'POST', `${BASE}/rfis/${id}/issue`, {
    version: rowVersion,
  });
  expect(issued.statusCode, issued.body).toBe(200);
  await deliver();
  return id;
}

beforeAll(async () => {
  await startWorld();
  await join('manager');
  await join('rivalManager');
  ids.atCheck = await sent();
  ids.atConsultant = await sent();
  await decide('checker', ids.atConsultant, { outcome: 'approved' });
  ids.returned = await sent();
  await decide('checker', ids.returned, { outcome: 'approved' });
  await decide('resident', ids.returned, {
    outcome: 'revise_and_resubmit',
    comment: 'Resubmit the data.',
  });
  ids.approved = await sent();
  await decide('checker', ids.approved, { outcome: 'approved' });
  await decide('resident', ids.approved, { outcome: 'approved' });
  await deliver();
  ids.open = await asked('Ceiling height, corridor L7');
  ids.late = await asked('Door frame finish, lobby');
  // In the asker's register, and not yet open.
  await drafted('Skirting height, stair 2');
  // Time cannot be waited for: the due day of one request is set in the past.
  await run(`alter table rfis disable trigger user`);
  await run(`update rfis set due_on = '2000-01-02' where id = $1`, [ids.late]);
  await run(`alter table rfis enable trigger user`);
});
afterAll(stopWorld);

async function ready<T>(who: Person, widget: string): Promise<T | 'not offered'> {
  const response = await call(who, 'GET', `${BASE}/widgets/${widget}/data`);
  if (response.statusCode === 404) return 'not offered';
  expect(response.statusCode, `${who} ${widget}: ${response.body}`).toBe(200);
  const answer = response.json<WidgetData>();
  if (answer.status !== 'ready') throw new Error(`${widget} is ${answer.status}`);
  return answer.data as T;
}

/** A register's rows as `who` lists them, or that the register is closed to them. */
async function listed<T>(who: Person, path: string): Promise<readonly T[] | 'not offered'> {
  const response = await call(who, 'GET', `${BASE}/${path}`);
  if (response.statusCode === 403) return 'not offered';
  expect(response.statusCode, `${who} ${path}: ${response.body}`).toBe(200);
  return response.json<{ data: T[] }>().data;
}

const figures = (card: RegisterWidget): Record<string, number> => ({
  value: card.value,
  ...Object.fromEntries(card.figures.map(({ key, value }) => [key, value])),
});

describe('open requests for information (W05)', () => {
  it.each(PARTIES)('counts for %s what their register lists', async (who) => {
    const card = await ready<RegisterWidget>(who, 'W05');
    const rows = await listed<RfiResponse>(who, 'rfis?limit=100');
    if (rows === 'not offered' || card === 'not offered') {
      expect(card).toBe(rows);
      return;
    }
    const of = (state: string) => rows.filter((row) => row.state === state).length;
    const overdue = await listed<RfiResponse>(who, 'rfis?limit=100&filter%5Boverdue%5D=true');

    expect(figures(card)).toEqual({
      value: of('open') + of('clarification_requested') + of('answered'),
      awaitingAnswer: of('open'),
      clarification: of('clarification_requested'),
      answered: of('answered'),
      overdue: overdue === 'not offered' ? -1 : overdue.length,
    });
  });

  it('is not an empty comparison: the asker and the asked see both requests, one late', async () => {
    for (const who of ['engineer', 'resident'] as const) {
      const card = await ready<RegisterWidget>(who, 'W05');
      expect(card === 'not offered' ? card : figures(card), who).toMatchObject({
        value: 2,
        overdue: 1,
      });
    }
    const outside = await ready<RegisterWidget>('rivalManager', 'W05');
    expect(outside === 'not offered' ? 0 : outside.value).toBe(0);
  });
});

describe('a reader limited to another discipline', () => {
  it.each(['W05', 'W06'])('counts nothing on %s, as their register lists nothing', async (id) => {
    const card = await ready<RegisterWidget>('mechanical', id);

    expect(card === 'not offered' ? card : card.value).toBe(0);
  });
});

describe('where the submittals stand (W06)', () => {
  it.each(PARTIES)('counts for %s what their register lists', async (who) => {
    const card = await ready<RegisterWidget>(who, 'W06');
    const rows = await listed<SubmittalResponse>(who, 'submittals?limit=100');
    if (rows === 'not offered' || card === 'not offered') {
      expect(card).toBe(rows);
      return;
    }
    const among = (...states: string[]) => rows.filter((row) => states.includes(row.state)).length;
    const late = await listed<SubmittalResponse>(
      who,
      'submittals?limit=100&filter%5Breview%5D=late',
    );

    expect(figures(card)).toEqual({
      value: among('submitted', 'in_review'),
      sentBack: among('returned', 'rejected'),
      approved: among('approved', 'approved_with_comments'),
      reviewLate: late === 'not offered' ? -1 : late.length,
    });
  });

  it('is not an empty comparison, and shows another contractor nothing', async () => {
    const own = await ready<RegisterWidget>('manager', 'W06');
    expect(own === 'not offered' ? own : figures(own)).toMatchObject({
      value: 2,
      sentBack: 1,
      approved: 1,
    });
    const outside = await ready<RegisterWidget>('rivalManager', 'W06');
    expect(outside === 'not offered' ? 0 : outside.value).toBe(0);
  });

  it('counts a review as late after the day it was due', async () => {
    await run(`alter table submittal_revisions disable trigger user`);
    await run(
      `update submittal_revisions set review_due_on = '2000-01-02' where submittal_id = $1`,
      [ids.atCheck],
    );
    await run(`alter table submittal_revisions enable trigger user`);

    const card = await ready<RegisterWidget>('manager', 'W06');

    expect(card === 'not offered' ? card : figures(card)).toMatchObject({ reviewLate: 1 });
  });
});

describe('the approval queue (W32)', () => {
  const queue = async (who: Person) => {
    const card = await ready<WorkListWidget>(who, 'W32');
    return card === 'not offered' ? card : card.items.map((item) => item.recordId);
  };

  it('holds for each reviewer the step that is theirs to approve, and nothing else', async () => {
    expect(await queue('manager')).toEqual([ids.atCheck]);
    expect(await queue('resident')).toEqual([ids.atConsultant]);
  });

  it('is not offered to a role without the review permission, whose step My Work holds', async () => {
    // The design binds W32 to `approval_step:review`; the contractor's controller checks without it.
    expect(await queue('checker')).toBe('not offered');
  });

  it('leaves out what waits as other work: a sent-back record, a request to answer', async () => {
    const mine = await ready<WorkListWidget>('resident', 'W01');
    expect(mine === 'not offered' ? [] : mine.items.map((item) => item.recordId)).toContain(
      ids.open,
    );
    expect(await queue('resident')).not.toContain(ids.open);
    const theirs = await queue('manager');
    expect(theirs).not.toContain(ids.returned);
  });

  it.each(['developer', 'rivalManager'] as const)('gives %s nothing to approve', async (who) => {
    const found = await queue(who);
    expect(found === 'not offered' ? [] : found).toEqual([]);
  });
});
