/** Rights on authority approvals (design `authority-approvals-and-inspections.md` §3.1). */
import { describe, expect, it } from 'vitest';
import { PARTY_CEILINGS, type Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';

const held = (id: (typeof ROLE_IDS)[number]): readonly Permission[] => ROLE_GRANTS[id].permissions;

describe('authority approval rights', () => {
  it.each(ROLE_IDS.filter((id) => held(id).some((p) => p.startsWith('noc:'))))(
    '%s reads what it may act on',
    (role) => {
      expect(held(role)).toContain('noc:view');
    },
  );

  // The host uploads too: whoever of it may accept an item may also file one.
  it.each(ROLE_IDS.filter((id) => held(id).includes('noc:accept')))(
    '%s, which accepts items, also files them',
    (role) => {
      expect(held(role)).toContain('noc:create');
    },
  );

  it('lets a developer company file a certificate', () => {
    expect(PARTY_CEILINGS.developer).toContain('noc:create');
  });
});
