import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';
import { PARTY_CEILINGS } from './generated/catalogue.js';
import { isMoneyRole } from './money-roles.js';

const RATES = ['boq:view_price', 'boq:edit_price'] as const;
const holding = (permission: (typeof RATES)[number]) =>
  (Object.keys(ROLE_GRANTS) as RoleId[]).filter((role) =>
    (ROLE_GRANTS[role].permissions as readonly string[]).includes(permission),
  );

// Design bill-of-quantities.md section 2: a consultant never reads a rate of a bill.
describe('the rates of a bill of quantities', () => {
  it('are outside the consultant class whatever a role grants', () => {
    for (const permission of RATES) {
      expect(PARTY_CEILINGS.consultant).not.toContain(permission);
      expect(PARTY_CEILINGS.contractor).toContain(permission);
    }
    expect(PARTY_CEILINGS.developer).toContain('boq:view_price');
    expect(PARTY_CEILINGS.developer).not.toContain('boq:edit_price');
  });

  it('are read by the commercial roles of the two parties to a contract', () => {
    expect(holding('boq:view_price').sort()).toEqual(
      [
        'commercial_manager',
        'contractor_estimator',
        'developer_finance',
        'developer_representative',
        'quantity_surveyor',
      ].sort(),
    );
    expect(holding('boq:edit_price').sort()).toEqual(
      ['commercial_manager', 'contractor_estimator', 'quantity_surveyor'].sort(),
    );
  });

  it('make a role that reads them a money role', () => {
    for (const role of holding('boq:view_price')) expect(isMoneyRole(role), role).toBe(true);
  });
});
