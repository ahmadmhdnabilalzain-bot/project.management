import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { drawingSearchSource } from './drawing.search.js';

describe('drawings in search', () => {
  it('reads nothing for a person who may not open the register', async () => {
    const principal = {
      userId: 'u',
      tenantId: 't',
      orgId: 'o',
      partyType: 'consultant',
      assignments: [],
    } as unknown as Principal;
    // Any use of the database would throw.
    const tx = null as never;

    const match = Object.assign(
      (): never => {
        throw new Error('The words were matched before the permission was asked.');
      },
      { wordsHeld: (): never => match(), answers: (): never => match() },
    );

    const found = await drawingSearchSource().find(tx, { principal, projectId: 'p' }, match);

    expect(found.ids).toEqual([]);
  });
});
