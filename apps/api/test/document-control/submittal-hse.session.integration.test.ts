/**
 * A method statement and a RAMS are reviewed by the consultant and by its HSE adviser side by side
 * (design 02 §2.4.6): both answer, and the worse code is the record's. Real application and
 * sessions.
 */
import type { ReviewCommentsResponse, SubmittalDetail } from '@pm/contracts';
import { reviewSheetV1, reviewStampV1 } from '@pm/doc-templates';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  call,
  command,
  commanded,
  DAY_MS,
  decide,
  fixture,
  join,
  type Person,
  read,
  run,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';
import { backdate } from '../support/backdate.js';
import {
  answers,
  draft,
  ownStep,
  seedActivity,
  sentBackWith,
  withBoth,
} from './submittal-hse.fixture.js';

/** Every document asked for, as `[whose review, what, code it prints, who it still awaits]`. */
async function papers(id: string) {
  const steps = (await read('resident', id)).reviewSteps;
  const { rows } = await run(
    `select j.cause_step_id, s.content -> 'data' as data from grt_document_render_jobs j
       join grt_document_render_snapshots s on s.job_id = j.id
       join submittal_revisions r on r.id = j.record_id where r.submittal_id = $1`,
    [id],
  );
  interface Data {
    readonly review?: { outcome: string; chain: { complete: boolean; awaiting?: string } };
    readonly stamp?: { outcome: string; chain: { complete: boolean; awaiting?: string } };
    readonly outcome?: string;
    readonly chain?: { complete: boolean; awaiting?: string };
  }
  return (rows as { cause_step_id: string; data: Data }[])
    .map(({ cause_step_id: stepId, data }) => {
      const review = data.review;
      // What the worker would do with it: data a template refuses is a paper nobody gets.
      const template =
        review !== undefined
          ? reviewSheetV1
          : data.stamp === undefined && data.outcome !== undefined
            ? reviewStampV1
            : reviewSheetV1;
      template.compose({ data, theme: { organisation: 'Host' }, locale: 'en' });
      const printed = review ?? data.stamp ?? data;
      return [
        steps.find((step) => step.stepId === stepId)?.stepKey,
        review === undefined ? 'stamp' : 'sheet',
        printed.outcome,
        printed.chain?.complete === true ? null : (printed.chain?.awaiting ?? '?'),
      ];
    })
    .sort((a, b) => String(a).localeCompare(String(b)));
}

/** What the pair leaves on paper when both approve and one has a comment. */
const APPROVED_WITH_THE_WORSE_CODE = [
  ['consultantReview', 'sheet', 'approved_with_comments', null],
  ['consultantReview', 'stamp', 'approved_with_comments', null],
  ['hseReview', 'sheet', 'approved_with_comments', null],
];

beforeAll(async () => {
  await startStory();
  await seedActivity();
});
afterAll(stopStory);

const giveRole = (who: Person, role: string) =>
  run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     select tenant_id, id, $2, '{"disciplines":"all","locations":"all"}'::jsonb
       from project_members where user_id = $1`,
    [userOf(who), role],
  );
const takeRole = (who: Person, role: string) =>
  run(
    `delete from project_member_roles where role_key = $2
        and project_member_id in (select id from project_members where user_id = $1)`,
    [userOf(who), role],
  );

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
  });

  it('cannot send it to one person who is both, because two people answer', async () => {
    const id = await draft();
    await giveRole('resident', 'consultant_hse_adviser');

    const refused = await command('engineer', id, 'submit');
    await takeRole('resident', 'consultant_hse_adviser');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<{ code: string }>().code).toBe('SUBMITTAL_NO_REVIEWER');
  });
});

describe('the review of a method statement', () => {
  beforeAll(async () => {
    await join('hse');
  });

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

  it.each([
    // Who holds both rights, which review they answer, and what else they hold.
    ['resident', 'consultantReview', 'consultant_hse_adviser'],
    ['hse', 'hseReview', 'resident_engineer'],
  ] as const)(
    'never lets one person answer both: %s, having answered %s',
    async (who, first, second) => {
      await giveRole(who, second);
      try {
        const id = await withBoth();
        const steps = (await read(who, id)).reviewSteps;
        const one = steps.find((step) => step.stepKey === first);
        const two = steps.find((step) => step.stepKey !== first && step.status === 'open');
        if (one === undefined || two === undefined) throw new Error('Both reviews are open.');
        const answered = await decide(who, id, { outcome: 'approved' }, one);
        expect(answered.statusCode, answered.body).toBe(200);

        const after = (await read(who, id)).reviewSteps;
        expect(after.flatMap((step) => step.choices)).toEqual([]);
        const again = after.find((step) => step.stepId === two.stepId) ?? two;
        const refused = await decide(who, id, { outcome: 'approved' }, again);
        expect(refused.json<{ code: string }>().code).toBe('SEGREGATION_OF_DUTIES');
        expect((await read('engineer', id)).state).toBe('in_review');
      } finally {
        await takeRole(who, second);
      }
    },
  );

  it('asks for the HSE right again at the decision, not only when the step opened', async () => {
    const id = await withBoth();
    const step = await ownStep('hse', id);
    await giveRole('hse', 'resident_engineer');
    await takeRole('hse', 'consultant_hse_adviser');
    try {
      const refused = await decide('hse', id, { outcome: 'approved' }, step);

      expect(refused.statusCode, refused.body).toBe(403);
    } finally {
      await giveRole('hse', 'consultant_hse_adviser');
      await takeRole('hse', 'resident_engineer');
    }
  });

  it('asks for the consultant’s own role again too: the adviser’s role is not enough', async () => {
    await giveRole('resident', 'consultant_hse_adviser');
    try {
      const id = await withBoth();
      const step = (await read('resident', id)).reviewSteps.find(
        (each) => each.stepKey === 'consultantReview',
      );
      if (step === undefined) throw new Error('The consultant’s review is open.');
      await takeRole('resident', 'resident_engineer');
      const refused = await decide('resident', id, { outcome: 'approved' }, step);
      await giveRole('resident', 'resident_engineer');

      expect(refused.statusCode, refused.body).toBe(403);
    } finally {
      await takeRole('resident', 'consultant_hse_adviser');
    }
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

  it('keeps that date also when it has passed before the second answer', async () => {
    const id = await withBoth();
    await answers('hse', id, sentBackWith('No fall protection.', workingDayIn(14)));
    const passed = '2026-01-05';
    await backdate(
      fixture.postgres.adminPool,
      'update submittal_revisions set resubmission_due_on = $1 where submittal_id = $2',
      [passed, id],
    );
    expect((await read('resident', id)).proposedResubmissionOn).toBe(passed);

    const other = await decide(
      'resident',
      id,
      sentBackWith('The sequence is wrong.', workingDayIn(28)),
      await ownStep('resident', id),
    );
    expect(other.json<{ errors: unknown[] }>().errors).toEqual([
      { path: 'resubmissionDueOn', message: `ALREADY_SET:${passed}` },
    ]);
    await answers('resident', id, sentBackWith('The sequence is wrong.', passed));

    expect((await read('engineer', id)).resubmissionDueOn).toBe(passed);
  });
});

describe('what is printed of two reviews that both approve', () => {
  const withComments = { outcome: 'approved_with_comments', comment: 'Add the rescue plan.' };

  it.each([
    ['resident', 'hse'],
    ['hse', 'resident'],
  ] as const)('waits for both, %s first, and prints the worse code', async (first, second) => {
    const id = await withBoth();
    const body = (who: Person) => (who === 'hse' ? withComments : { outcome: 'approved' });

    await answers(first, id, body(first));
    expect(await papers(id)).toEqual([]);
    await answers(second, id, body(second));

    expect(await papers(id)).toEqual(APPROVED_WITH_THE_WORSE_CODE);
  });

  const reject = { outcome: 'rejected', comment: 'No rescue plan.' };
  const revise = sentBackWith('The sequence is wrong.');

  /** The three papers of a pair that sends back: the file carries the consultant's stamp. */
  const withTheCode = (code: string) =>
    APPROVED_WITH_THE_WORSE_CODE.map(([step, kind]) => [step, kind, code, null]);

  it.each([
    ['rejected', 'hse', reject, 'resident', revise],
    ['rejected', 'resident', revise, 'hse', reject],
    ['revise_and_resubmit', 'resident', { outcome: 'approved' }, 'hse', revise],
    ['revise_and_resubmit', 'hse', revise, 'resident', { outcome: 'approved' }],
  ] as const)(
    'prints %s when both are in, %s answering first',
    async (worse, first, firstAnswer, second, secondAnswer) => {
      const id = await withBoth();

      await answers(first, id, firstAnswer);
      expect(await papers(id)).toEqual([]);
      await answers(second, id, secondAnswer);

      expect((await read('engineer', id)).state).toBe(
        worse === 'rejected' ? 'rejected' : 'returned',
      );
      expect(await papers(id)).toEqual(withTheCode(worse));
    },
  );
});

describe('a code that is not the one the reviewer answered', () => {
  it('says so on their sheet, beside the code of the review', async () => {
    const id = await withBoth();
    await answers('resident', id, { outcome: 'approved' });
    await answers('hse', id, { outcome: 'approved_with_comments', comment: 'Add the plan.' });

    const { rows } = await run(
      `select j.cause_step_id, s.content -> 'data' -> 'comments' as comments
         from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
         join submittal_revisions r on r.id = j.record_id
        where r.submittal_id = $1 and j.template = 'review-sheet'`,
      [id],
    );
    const steps = (await read('resident', id)).reviewSteps;
    const saidOn = (key: string) => {
      const step = steps.find((each) => each.stepKey === key);
      const row = (rows as { cause_step_id: string; comments: { text: string }[] }[]).find(
        (each) => each.cause_step_id === step?.stepId,
      );
      return row?.comments.map((comment) => comment.text);
    };
    expect(saidOn('consultantReview')).toEqual([
      'resident answered A, Approved. The code on this sheet is that of the review as a whole, ' +
        'the worse of its two answers.',
    ]);
    expect(saidOn('hseReview')).toEqual(['Add the plan.']);
  });
});

describe('one review sending it back while the other is not in', () => {
  it('puts no approval on paper when the other then approves', async () => {
    const id = await withBoth();

    await answers('hse', id, sentBackWith('No fall protection.'));
    await answers('resident', id, { outcome: 'approved' });

    const returned = await read('engineer', id);
    expect(returned.state).toBe('returned');
    expect(returned.reviewSheets).toHaveLength(2);
    const printed = (await papers(id)).map(([, , code]) => code);
    expect(new Set(printed)).toEqual(new Set(['revise_and_resubmit']));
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
