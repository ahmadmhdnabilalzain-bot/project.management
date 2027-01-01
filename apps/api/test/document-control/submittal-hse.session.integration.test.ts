/**
 * A method statement and a RAMS are reviewed by the consultant and by its HSE adviser side by side
 * (design 02 §2.4.6): both answer, and the worse code is the record's. Real application and
 * sessions.
 */
import type { ReviewCommentsResponse, SubmittalDetail } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { seedWorkPackage } from '../support/work-package.js';
import {
  addFile,
  call,
  command,
  commanded,
  create,
  DAY_MS,
  decide,
  decided,
  fixture,
  join,
  type Person,
  read,
  run,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

let activity: string;

beforeAll(async () => {
  await startStory();
  const owner = { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: userOf('engineer') };
  activity = await seedWorkPackage(run, owner, { nodeType: 'activity' });
});
afterAll(stopStory);

async function draft(): Promise<string> {
  const id = await create({
    kind: 'method_statement',
    activityNodeId: activity,
    countryOfOrigin: undefined,
  });
  await addFile(id, 'primary');
  await addFile(id, 'hazard_summary');
  return id;
}

async function withBoth(): Promise<string> {
  const id = await draft();
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
  return id;
}

/** The step of this person's own review, which is the one they are offered a choice on. */
async function ownStep(who: Person, id: string) {
  const step = (await read(who, id)).reviewSteps.find((each) => each.choices.length > 0);
  if (step === undefined) throw new Error(`${who} has no step to decide.`);
  return step;
}

async function answers(who: Person, id: string, body: object): Promise<void> {
  const response = await decide(who, id, body, await ownStep(who, id));
  expect(response.statusCode, response.body).toBe(200);
}

const sentBackWith = (comment: string, resubmissionDueOn?: string) => ({
  outcome: 'revise_and_resubmit',
  comment,
  ...(resubmissionDueOn === undefined ? {} : { resubmissionDueOn }),
});

/** The first Wednesday or later weekday at least this many days on: a working day in the UAE. */
function workingDayIn(days: number): string {
  let day = new Date(Date.now() + days * DAY_MS);
  while (day.getUTCDay() !== 3) day = new Date(day.getTime() + DAY_MS);
  return day.toISOString().slice(0, 10);
}

describe('a project whose consultant has no HSE adviser', () => {
  it('cannot send a method statement, and says what is missing', async () => {
    const id = await draft();

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<{ code: string }>().code).toBe('SUBMITTAL_NO_REVIEWER');
    expect((await read('engineer', id)).state).toBe('draft');
    await join('hse');
  });
});

describe('the review of a method statement', () => {
  it('opens for the consultant and the HSE adviser together, each with their own step', async () => {
    const id = await withBoth();

    const open = (await read('engineer', id)).reviewSteps.filter((step) => step.status === 'open');
    expect(open.map((step) => step.stepKey).sort()).toEqual(['consultantReview', 'hseReview']);
    expect(new Set(open.map((step) => step.stageIndex))).toEqual(new Set([1]));
    expect((await ownStep('resident', id)).stepKey).toBe('consultantReview');
    expect((await ownStep('hse', id)).stepKey).toBe('hseReview');
  });

  it('does not let either decide the other review, and no one else either', async () => {
    const id = await withBoth();
    const theirs = await ownStep('hse', id);
    const own = await ownStep('resident', id);

    for (const [who, step] of [
      ['resident', theirs],
      ['hse', own],
      ['developer', theirs],
      ['engineer', theirs],
    ] as const) {
      const refused = await decide(who, id, { outcome: 'approved' }, step);
      expect(refused.statusCode, `${who}: ${refused.body}`).toBe(403);
    }
    const stranger = await decide('stranger', id, { outcome: 'approved' }, theirs);
    expect(stranger.statusCode, stranger.body).toBe(404);
  });

  it('is approved only when both have answered, with the worse of the two codes', async () => {
    const id = await withBoth();

    await answers('hse', id, {
      outcome: 'approved_with_comments',
      comment: 'Add the rescue plan.',
    });
    expect((await read('engineer', id)).state).toBe('in_review');
    await answers('resident', id, { outcome: 'approved' });

    expect((await read('engineer', id)).state).toBe('approved_with_comments');
    expect((await read('developer', id)).state).toBe('approved_with_comments');
  });

  it('is returned when the HSE adviser sends it back after the consultant approved', async () => {
    const id = await withBoth();

    await answers('resident', id, { outcome: 'approved' });
    await answers('hse', id, sentBackWith('No fall protection.'));

    const returned = await read('engineer', id);
    expect(returned.state).toBe('returned');
    expect(returned.resubmissionDueOn).not.toBeNull();
    const next: SubmittalDetail = await commanded('engineer', id, 'revisions');
    expect(next).toMatchObject({ revisionNo: 2, state: 'draft' });
  });

  it('keeps the date the first of the two named for sending it again', async () => {
    const id = await withBoth();
    const first = workingDayIn(14);

    await answers('hse', id, sentBackWith('No fall protection.', first));
    expect((await read('resident', id)).proposedResubmissionOn).toBe(first);
    // Until both have answered, the date would tell the contractor what one of them said.
    const early = await read('engineer', id);
    expect(early.resubmissionDueOn).toBeNull();
    expect(early.proposedResubmissionOn).not.toBe(first);

    const other = await decide(
      'resident',
      id,
      sentBackWith('The sequence is wrong.', workingDayIn(28)),
      await ownStep('resident', id),
    );
    expect(other.statusCode, other.body).toBe(400);
    expect(other.json<{ errors: unknown[] }>().errors).toEqual([
      { path: 'resubmissionDueOn', message: `ALREADY_SET:${first}` },
    ]);
    await answers('resident', id, sentBackWith('The sequence is wrong.'));
    expect((await read('engineer', id)).resubmissionDueOn).toBe(first);
  });
});

describe('one review sending it back while the other is not in', () => {
  it('leaves no approval on paper when the other then approves', async () => {
    const id = await withBoth();

    await answers('hse', id, sentBackWith('No fall protection.'));
    await answers('resident', id, { outcome: 'approved' });

    const returned = await read('engineer', id);
    expect(returned.state).toBe('returned');
    const hseStep = returned.reviewSteps.find((step) => step.stepKey === 'hseReview');
    expect(returned.reviewSheets.map((sheet) => sheet.stepId)).toEqual([hseStep?.stepId]);
    expect(returned.stampedFiles).toEqual([]);
  });

  it('is not told to the contractor by withdrawing', async () => {
    const id = await withBoth();
    await answers('hse', id, sentBackWith('No fall protection.'));

    await commanded('manager', id, 'withdraw');
    const withdrawn = await read('engineer', id);

    expect(withdrawn.state).toBe('withdrawn');
    expect(withdrawn.resubmissionDueOn).toBeNull();
    expect(withdrawn.revisions.map((revision) => revision.resubmissionDueOn)).toEqual([null]);
    const hse = withdrawn.reviewSteps.find((step) => step.stepKey === 'hseReview');
    expect(hse).toMatchObject({ outcome: null, comment: null });
    expect(withdrawn.reviewSheets).toEqual([]);
  });
});

describe('a round withdrawn while one review had not answered', () => {
  it('keeps what the other wrote on the file sealed, and asks no answer to it', async () => {
    const id = await withBoth();
    const comments = `/submittals/${id}/revisions/1/comments`;
    const seen = async (who: Person) => {
      const answer = await call(who, 'GET', comments);
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json<ReviewCommentsResponse>();
    };
    const written = await call('hse', 'POST', comments, {
      body: { body: 'No rescue plan.', lang: 'en' },
    });
    expect(written.statusCode, written.body).toBe(201);
    await answers('hse', id, {
      ...sentBackWith('No fall protection.'),
      reviewDrafts: (await seen('hse')).stepDrafts,
    });

    await commanded('manager', id, 'withdraw');

    for (const who of ['engineer', 'manager', 'developer'] as const) {
      expect((await seen(who)).data, who).toEqual([]);
    }
    expect((await seen('hse')).data).toHaveLength(1);
    // The database holds the rule too, whatever a query forgets.
    const stored = await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`select id from review_comments`),
    );
    expect(stored.rows).toEqual([]);
    const points = await call('resident', 'GET', `/submittals/${id}/revisions/1/points`);
    expect(points.statusCode, points.body).toBe(200);
    expect(points.json<{ data: unknown[] }>().data).toEqual([]);
  });
});
