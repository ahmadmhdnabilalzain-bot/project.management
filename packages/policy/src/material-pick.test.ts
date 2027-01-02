import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';

describe('the approved materials of a material inspection', () => {
  it('can be listed by every role that may raise one', () => {
    const raising = ROLE_IDS.filter((id) => ROLE_GRANTS[id].permissions.includes('mir:create'));
    const without = raising.filter((id) => {
      const { permissions } = ROLE_GRANTS[id];
      return !['submittal:view', 'submittal:pick_approved'].some((one) =>
        permissions.includes(one as never),
      );
    });

    expect(raising.length).toBeGreaterThan(0);
    expect(without).toEqual([]);
  });
});
