/**
 * The review of a submittal through the engine: the contractor's check, the consultant's code, and
 * what each company is told at every point.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { fixture, users } from './submittal-submit.fixture.js';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { toSubmittalDetail } from '../../src/modules/document-control/submittals/submittal.mapper.js';
import {
  actors,
  addRival,
  draft,
  everything,
  send,
  startReview,
  type Person,
} from './submittal-review.fixture.js';

let review: Awaited<ReturnType<typeof startReview>>;

beforeAll(async () => {
  review = await startReview();
  // The tenant's own chain without a signature: signing has its own tests.
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      definition: SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
      publishedBy: users.engineer,
    }),
  );
});

afterAll(async () => {
  await review.stop();
});

const COMMENT = 'Add the slip resistance test report.';

/** Sends a draft and forwards it, so the consultant's step is open. */
async function forwarded() {
  const { submittalId } = await draft();
  await send(submittalId);
  await review.decide('checker', submittalId, 'approved');
  return submittalId;
}

const admin = (text: string, values: unknown[]) => fixture.postgres.adminPool.query(text, values);

async function seenBy(who: Person, submittalId: string) {
  const submittal = await review.get(who, submittalId);
  const actor = actors[who];
  return toSubmittalDetail(submittal, {
    caller: { orgId: actor.organisationId, userId: actor.userId },
    access: everything,
  });
}

const stepsSeenBy = async (who: Person, submittalId: string) =>
  (await seenBy(who, submittalId)).reviewSteps.map((step) => ({
    step: step.stepKey,
    at: step.organisationId,
    status: step.status,
    code: step.outcomeCode,
    comment: step.comment,
    choices: step.choices.map((choice) => choice.outcomeCode),
  }));

const waitingFor = async (who: Person) => (await review.waitingFor(who)).map((item) => item.id);

describe('the review of a submittal', () => {
  it('shows the submitter the step, the company and since when', async () => {
    const { submittalId } = await draft();
    await send(submittalId);

    const sent = await seenBy('engineer', submittalId);

    expect(sent.reviewSteps).toMatchObject([
      { stepKey: 'contractorCheck', organisationId: IDS.contractor, status: 'open' },
    ]);
    expect(sent.reviewSteps[0]?.openedAt).not.toBeNull();
    await expect(waitingFor('checker')).resolves.toContain(submittalId);
    await expect(waitingFor('resident')).resolves.not.toContain(submittalId);
  });

  it('passes to the consultant, who then sees it waiting for them', async () => {
    const submittalId = await forwarded();

    await expect(stepsSeenBy('resident', submittalId)).resolves.toMatchObject([
      // The contractor's check is theirs alone.
      { step: 'contractorCheck', status: 'decided', code: null, comment: null },
      { step: 'consultantReview', status: 'open', choices: ['A', 'B', 'C', 'D'] },
    ]);
    await expect(waitingFor('resident')).resolves.toContain(submittalId);
    await expect(waitingFor('checker')).resolves.not.toContain(submittalId);
    await expect(stepsSeenBy('engineer', submittalId)).resolves.toMatchObject([
      { step: 'contractorCheck', code: 'A' },
      { step: 'consultantReview', at: IDS.consultant, status: 'open', choices: [] },
    ]);
  });

  it('sends it back with a code and a comment that everyone on it then reads', async () => {
    const submittalId = await forwarded();

    await review.decide('resident', submittalId, 'revise_and_resubmit', COMMENT);

    for (const who of ['engineer', 'resident'] as const) {
      const seen = await seenBy(who, submittalId);
      expect(seen).toMatchObject({ state: 'returned', workMayProceed: false, outcomeCode: 'C' });
      expect(seen.reviewSteps.at(-1)).toMatchObject({ outcomeCode: 'C', comment: COMMENT });
    }
    await expect(waitingFor('resident')).resolves.not.toContain(submittalId);
  });

  it('closes as approved when the consultant approves', async () => {
    const submittalId = await forwarded();

    await review.decide('resident', submittalId, 'approved');

    await expect(seenBy('engineer', submittalId)).resolves.toMatchObject({
      state: 'approved',
      workMayProceed: true,
    });
  });

  it('lets the developer read what reached the consultant', async () => {
    const submittalId = await forwarded();

    // What the developer is told of its steps is the mapper's part: `submittal-readers`.
    await expect(review.get('developer', submittalId)).resolves.toMatchObject({ id: submittalId });
  });

  it('shows a company with no part in it nothing at all', async () => {
    await addRival();
    const submittalId = await forwarded();

    await expect(review.get('rival', submittalId)).rejects.toMatchObject({ status: 404 });
  });

  it('keeps a recorded step unchanged, whoever writes', async () => {
    const submittalId = await forwarded();

    await expect(review.rewriteSteps(submittalId)).rejects.toMatchObject({
      cause: { message: expect.stringContaining('recorded review step') as string },
    });
  });
});

const consultant = (status: string) =>
  admin(`update participants set status = $3 where project_id = $1 and organisation_id = $2`, [
    IDS.projectA1,
    IDS.consultant,
    status,
  ]);
const residentMembership = (status: string) =>
  admin(`update memberships set status = $2 where user_id = $1`, [users.resident, status]);

describe('a check that would open a step nobody can take', () => {
  it.each([
    ['the consultant is suspended', () => consultant('suspended'), () => consultant('active')],
    [
      'its only reviewer is deactivated',
      () => residentMembership('inactive'),
      () => residentMembership('active'),
    ],
  ])('is refused while %s, and works once a reviewer is back', async (_, spoil, restore) => {
    const { submittalId } = await draft();
    await send(submittalId);
    const before = await review.openStep(submittalId);

    await spoil();
    try {
      await expect(review.decide('checker', submittalId, 'approved')).rejects.toMatchObject({
        code: 'SUBMITTAL_NO_REVIEWER',
        status: 422,
        message: expect.stringMatching(
          /^Consultant .*"submittal:approve" or "submittal:reject"/,
        ) as string,
      });
    } finally {
      await restore();
    }

    // Nothing of the refused decision is left: the check is open as it was.
    await expect(review.openStep(submittalId)).resolves.toEqual(before);
    await expect(stepsSeenBy('engineer', submittalId)).resolves.toMatchObject([
      { step: 'contractorCheck', status: 'open', code: null },
    ]);
    await expect(review.get('resident', submittalId)).rejects.toMatchObject({ status: 404 });

    await review.decide('checker', submittalId, 'approved');
    await expect(stepsSeenBy('resident', submittalId)).resolves.toMatchObject([
      { step: 'contractorCheck', status: 'decided' },
      { step: 'consultantReview', status: 'open', choices: ['A', 'B', 'C', 'D'] },
    ]);
  });
});
