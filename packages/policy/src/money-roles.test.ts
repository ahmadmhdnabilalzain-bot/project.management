import { describe, expect, it } from 'vitest';
import { ROLE_IDS } from './generated/role-grants.js';
import { isMoneyRole } from './money-roles.js';

describe('money roles (RULINGS 32)', () => {
  it.each([
    'quantity_surveyor',
    'commercial_manager',
    'finance_manager',
    'project_accountant',
    'contractor_hr',
    'project_manager',
  ] as const)('%s opens money', (role) => {
    expect(isMoneyRole(role)).toBe(true);
  });

  it.each([
    'site_engineer',
    'foreman',
    'timekeeper_hr',
    'qa_qc_engineer',
    'inspector',
    // Reads the items and quantities of a bill, and none of its prices.
    'developer_representative',
  ] as const)('%s does not', (role) => {
    expect(isMoneyRole(role)).toBe(false);
  });

  it('answers for every role of the list', () => {
    expect(ROLE_IDS.filter((role) => isMoneyRole(role)).length).toBeGreaterThan(5);
  });
});
