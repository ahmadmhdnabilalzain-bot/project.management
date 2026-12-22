import { ROLE_GRANTS } from '@pm/policy';
import { describe, expect, it } from 'vitest';

const holders = (permission: string): string[] =>
  Object.values(ROLE_GRANTS)
    .filter((role) => (role.permissions as readonly string[]).includes(permission))
    .map((role) => role.id);

/**
 * The routes that change the matrix and the types rely on the catalogue: the resource they check
 * names the caller's own organisation. A role that gained one of these permissions could edit the
 * tenant's reference data from a guest company, so the holders are pinned (design section 2.3).
 */
describe('who holds the reference edit permissions', () => {
  it.each(['document_requirement:edit', 'document_type:edit'])(
    'gives %s to the tenant administrator only',
    (permission) => {
      expect(holders(permission)).toEqual(['tenant_admin']);
    },
  );
});
