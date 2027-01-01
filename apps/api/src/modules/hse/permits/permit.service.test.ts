/** The service asks for the right to create by itself, also when a route guard already did. */
import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { PermitService, type ServiceDependencies } from './permit.service.js';

const principal = {
  userId: 'u',
  tenantId: 't',
  orgId: 'o',
  assignments: [],
} as unknown as Principal;

describe('asking for a permit', () => {
  it('is refused to somebody without a role that may', () => {
    const service = new PermitService({} as ServiceDependencies);
    expect(() => {
      service.assertMayCreate({ principal, projectId: 'p' });
    }).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }) as Error);
  });
});
