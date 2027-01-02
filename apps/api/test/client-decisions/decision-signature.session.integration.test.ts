/**
 * An approval needs a signature, and signing a decision is not built yet. These run the API as it
 * is wired for an installation: no approval is recorded, and a return still goes through.
 */
import type { DecisionUpdateList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, startStory, stopStory } from '../document-control/submittal-story.fixture.js';
import {
  createdDecision,
  DECISIONS,
  decisionStep,
  readDecision,
  sentDecision,
} from './decision-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

const untouched = async (id: string) => {
  expect(await readDecision('developer', id)).toMatchObject({
    status: 'open',
    selectedOptionId: null,
    decisionNote: null,
    decidedAt: null,
  });
  const updates = await call('manager', 'GET', `${DECISIONS}/${id}/updates`);
  const kinds = updates.json<DecisionUpdateList>().data.map((row) => row.kind);
  expect(kinds).not.toContain('decided');
};

describe('an approval without a signature', () => {
  it('is refused for a choice, and nothing is recorded', async () => {
    const decision = await sentDecision('manager');

    const response = await decisionStep('developer', decision.id, 'answer', {
      selectedOptionId: decision.options[0]?.id,
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({
      code: 'SIGNATURE_REQUIRED',
      detail: expect.stringContaining('Nothing was recorded') as unknown,
    });
    await untouched(decision.id);
  });

  it('is refused for a written answer', async () => {
    const draft = await createdDecision('manager', { responseKind: 'answer' });
    expect((await decisionStep('manager', draft.id, 'submit')).statusCode).toBe(200);

    const response = await decisionStep('developer', draft.id, 'answer', { note: 'Use granite.' });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'SIGNATURE_REQUIRED' });
    await untouched(draft.id);
  });

  it('does not stop a request for other options', async () => {
    const decision = await sentDecision('manager');

    const response = await decisionStep('developer', decision.id, 'return', {
      comment: 'Show a darker stone.',
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ status: 'returned' });
  });
});
