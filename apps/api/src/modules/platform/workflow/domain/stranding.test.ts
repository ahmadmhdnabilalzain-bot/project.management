/** Who loses their work item on the other steps of a stage once one step is decided. */
import { describe, expect, it } from 'vitest';
import type { Run } from './stage.js';
import { announceNarrowedSiblings } from './stranding.js';

const open = (id: string, awaitingSince: Date | null) => ({
  id,
  key: id,
  stageIndex: 0,
  status: 'open',
  awaitingSince,
  candidates: [{ userId: 'author', organisationId: 'org' }],
});

describe('narrowing the other steps of a stage', () => {
  it('leaves a step with a question waiting, whose item is the reply the submitter owes', () => {
    const run = {
      state: { steps: [open('asked', new Date()), open('waiting', null)] },
      flat: ['asked', 'waiting'].map((key) => ({ step: { key, distinctActors: true } })),
      effects: [],
    } as unknown as Run;

    announceNarrowedSiblings(run, 0, ['author']);

    expect(run.effects).toEqual([
      { type: 'assignees_changed', stepId: 'waiting', userId: 'author' },
    ]);
  });
});
