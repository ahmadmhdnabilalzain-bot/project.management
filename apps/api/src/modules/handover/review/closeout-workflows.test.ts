import { describe, expect, it } from 'vitest';
import { CloseoutReviewWorkflow } from './closeout-review.workflow.js';
import { CloseoutWaiverWorkflow } from './closeout-waiver.workflow.js';

const clock = { now: () => new Date('2027-01-01T08:00:00Z') };
/** Neither the database nor the log is touched before the cause is refused. */
const untouched = undefined as never;

describe('a decision that no person made', () => {
  it.each([
    ['review', new CloseoutReviewWorkflow(untouched, untouched, clock)],
    ['waiver', new CloseoutWaiverWorkflow(untouched, untouched, clock)],
  ])('is refused by the %s, so nothing is accepted or waived by time', async (_name, workflow) => {
    const context = { cause: { kind: 'system' } } as never;

    await expect(workflow.onStepDecided(untouched, context)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});
