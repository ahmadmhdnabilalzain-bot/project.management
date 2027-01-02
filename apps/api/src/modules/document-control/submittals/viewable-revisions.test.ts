import { describe, expect, it } from 'vitest';
import { viewableRevisions } from './viewable-revisions.js';

const revision = (id: string, state: string, disciplineCode: string | null = 'ARC') => ({
  id,
  submittalId: 's',
  state,
  ownerOrgId: 'o',
  disciplineCode,
  locationPath: null,
  createdBy: null,
});

const access = {
  mayView: (row: { disciplineCode: string | null }) => row.disciplineCode !== 'MEP',
};

describe('the revisions whose files a person may open', () => {
  it('are those not discarded and inside the person’s limits', () => {
    const rows = [
      revision('sent', 'submitted'),
      revision('dropped', 'discarded'),
      revision('other-trade', 'submitted', 'MEP'),
    ];

    expect(viewableRevisions(rows, access).map((row) => row.id)).toEqual(['sent']);
  });
});
