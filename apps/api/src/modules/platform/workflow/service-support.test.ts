import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { definition, serial, step } from './domain/fixtures.js';
import { decide, start } from './domain/testing.js';
import { summary } from './service-support.js';

describe('the state an audit entry hashes', () => {
  it('names a comment by its SHA-256, never by its words', async () => {
    const flow = definition(serial(step('only', { outcomes: ['approved', 'rejected'] })));
    const opened = await start(flow);
    const decided = await decide(opened.state, flow, 'only', {
      outcome: 'rejected',
      comment: 'The grid is wrong.',
    });

    const hashed = summary(decided.state);

    expect(hashed['comments']).toEqual([
      {
        id: decided.state.decisions[0]?.id,
        sha256: createHash('sha256').update('The grid is wrong.').digest('hex'),
      },
    ]);
    expect(JSON.stringify(hashed)).not.toContain('grid');
  });

  it('hashes stored text as it is, also text a later rule would refuse', async () => {
    const flow = definition(serial(step('only')));
    const opened = await start(flow);
    const decided = await decide(opened.state, flow, 'only');
    const stored = 'Old \u202E words ';
    const state = {
      ...decided.state,
      decisions: decided.state.decisions.map((decision) => ({ ...decision, comment: stored })),
    };

    expect(summary(state)['comments']).toMatchObject([
      { sha256: createHash('sha256').update(stored, 'utf8').digest('hex') },
    ]);
  });
});
