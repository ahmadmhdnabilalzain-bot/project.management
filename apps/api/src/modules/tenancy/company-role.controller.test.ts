import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { REQUIRE_PERMISSION_KEY } from '../../platform/authz/require-permission.decorator.js';
import { CompanyRoleController } from './company-role.controller.js';

const asks = (method: 'givable' | 'appoint'): unknown => {
  const handler = Object.getOwnPropertyDescriptor(CompanyRoleController.prototype, method)
    ?.value as object;
  return Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler);
};

describe('who reads which staff roles may be given', () => {
  // Every role that sees a company's people also gives roles today, so no session can tell the two
  // permissions apart: the declaration is what is held to.
  it('asks_for_what_giving_a_role_asks_for', () => {
    expect(asks('givable')).toMatchObject({ permission: 'role:assign' });
    expect(asks('appoint')).toMatchObject({ permission: 'role:assign' });
  });
});
