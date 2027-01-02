/** Who can read the price of a variation by role: the client and the contractor, never a consultant. */
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';

const holdsBoth = (party: string) =>
  ROLE_IDS.filter((id) => {
    const { parties, permissions } = ROLE_GRANTS[id];
    return (
      (parties as readonly string[]).includes(party) &&
      permissions.includes('variation:view') &&
      permissions.includes('contract:view_value')
    );
  }).sort();

describe('the price of a variation (L-086, L-090)', () => {
  it('is open to these roles of a developer company', () => {
    expect(holdsBoth('developer')).toEqual(['developer_finance', 'project_director']);
  });

  it('is open to no role of a consultant', () => {
    expect(holdsBoth('consultant')).toEqual([]);
  });
});
