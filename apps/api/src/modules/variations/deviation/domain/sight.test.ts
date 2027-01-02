import { DEVIATION_STATUSES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { statusesShownAs, statusShownOutside } from './sight.js';

describe('a status as an outsider is shown it', () => {
  it('names no outcome', () => {
    for (const status of ['awaiting_owner', 'accepted', 'rejected', 'ratified_as_variation']) {
      expect(DEVIATION_STATUSES.map(statusShownOutside)).not.toContain(status);
    }
  });

  it('is found by a filter exactly when it is shown', () => {
    for (const asked of DEVIATION_STATUSES) {
      const found = DEVIATION_STATUSES.filter((status) => statusShownOutside(status) === asked);
      expect([...statusesShownAs(asked)].sort(), asked).toEqual([...found].sort());
    }
  });
});
