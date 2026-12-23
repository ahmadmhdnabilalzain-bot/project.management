import { PARTY_CEILINGS, ROLE_GRANTS } from '@pm/policy';
import { describe, expect, it } from 'vitest';

/**
 * The work package list is guarded by `submittal:create` alone and is meant for whoever creates
 * or edits. That holds while nobody can be given `submittal:edit` without it.
 */
describe('who may edit a submittal', () => {
  const lacking = (grants: Readonly<Record<string, unknown>>) =>
    Object.entries(grants)
      .filter(([, granted]) => {
        const text = JSON.stringify(granted);
        return text.includes('"submittal:edit"') && !text.includes('"submittal:create"');
      })
      .map(([name]) => name);

  it('may also create one, by role and by party class', () => {
    expect(lacking(ROLE_GRANTS)).toEqual([]);
    expect(lacking(PARTY_CEILINGS)).toEqual([]);
  });
});
