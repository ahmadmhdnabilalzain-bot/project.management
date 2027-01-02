import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';
import { PARTY_CEILINGS } from './generated/catalogue.js';
import { isMoneyRole } from './money-roles.js';
import { PARTY_TYPE_CLASSES, PARTY_TYPE_EXCLUSIONS } from './party-narrowing.js';

const RATES = ['boq:view_price', 'boq:edit_price'] as const;
type ReviewPermission = 'boq:submit' | 'boq:review' | 'boq:approve';
const holding = (permission: (typeof RATES)[number] | ReviewPermission) =>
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

  it('are read by the commercial roles of the contractor, and the director and finance of the developer', () => {
    expect(holding('boq:view_price').sort()).toEqual(
      [
        'commercial_manager',
        'contractor_estimator',
        'developer_finance',
        'project_director',
        'quantity_surveyor',
      ].sort(),
    );
    expect(holding('boq:edit_price').sort()).toEqual(
      ['commercial_manager', 'contractor_estimator', 'quantity_surveyor'].sort(),
    );
  });

  // A quantity of a priced line moves its amount, so whoever changes a bill also reads its rates.
  it('are read by every role that may change a bill', () => {
    const editors = (Object.keys(ROLE_GRANTS) as RoleId[]).filter((role) =>
      (ROLE_GRANTS[role].permissions as readonly string[]).includes('boq:edit'),
    );
    expect(editors.length).toBeGreaterThan(0);
    for (const role of editors) expect(holding('boq:view_price'), role).toContain(role);
  });

  // The developer class never writes a rate, so only reading has to be taken from these two.
  it.each(['pmc', 'cost_consultant'])('are out of reach of the party type %s', (partyType) => {
    expect(PARTY_TYPE_EXCLUSIONS[partyType]).toContain('boq:view_price');
    expect(PARTY_TYPE_CLASSES[partyType]).toBe('developer');
    expect(PARTY_CEILINGS.developer).not.toContain('boq:edit_price');
  });

  it('make a role that reads them a money role', () => {
    for (const role of holding('boq:view_price')) expect(isMoneyRole(role), role).toBe(true);
  });
});

describe('the review of a bill of quantities', () => {
  it('is sent by the contractor, reviewed by the consultant and approved by the client', () => {
    expect(holding('boq:submit').sort()).toEqual(
      ['commercial_manager', 'contractor_estimator', 'quantity_surveyor'].sort(),
    );
    expect(holding('boq:review')).toEqual(['consultant_quantity_surveyor']);
    expect(holding('boq:approve')).toEqual(['project_director']);
  });

  it('is approved by nobody who may not read its prices', () => {
    for (const role of holding('boq:approve')) {
      expect(holding('boq:view_price'), role).toContain(role);
    }
  });

  it.each(['pmc', 'cost_consultant'])('is not approved by the party type %s', (partyType) => {
    expect(PARTY_TYPE_EXCLUSIONS[partyType]).toContain('boq:approve');
  });
});
