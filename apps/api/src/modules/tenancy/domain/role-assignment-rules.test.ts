import { COMPANY_ONLY_ROLE_IDS, COMPANY_STAFF_ROLE_IDS } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { assertRoleAssignable } from './role-assignment-rules.js';
import { TENANCY_RULES } from './tenancy.errors.js';

describe('a role for a project seat', () => {
  it.each(COMPANY_ONLY_ROLE_IDS)('is never the company role %s (RULINGS 15)', (roleKey) => {
    expect(() => {
      assertRoleAssignable(roleKey, 'project-1', {}, new Map());
    }).toThrow(expect.objectContaining({ rule: TENANCY_RULES.companyRole }));
  });

  it.each(COMPANY_STAFF_ROLE_IDS)(
    'may be %s, for the work of that project (RULINGS 29)',
    (roleKey) => {
      expect(() => {
        assertRoleAssignable(roleKey, 'project-1', {}, new Map());
      }).not.toThrow();
    },
  );
});
