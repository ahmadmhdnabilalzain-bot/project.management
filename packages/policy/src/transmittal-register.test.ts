import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS } from './generated/role-grants.js';

const transmittalRights = (role: keyof typeof ROLE_GRANTS) =>
  ROLE_GRANTS[role].permissions
    .map((grant) => (typeof grant === 'string' ? grant : grant.permission))
    .filter((permission) => permission.startsWith('transmittal:'));

describe('the register of transmittals', () => {
  it('is read by the site engineer, who submits, and no more than read', () => {
    expect(transmittalRights('site_engineer')).toEqual(['transmittal:view']);
  });
});
