import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import { ContractDecisions } from './contract-decisions.js';

const principal: Principal = {
  userId: 'u1',
  tenantId: 't1',
  orgId: 'o1',
  partyType: 'consultant',
  partyTypeId: 'lead_consultant',
  assignments: [],
};
const caller = { principal, projectId: 'p1', participantId: 'x1' };

describe('the register’s decision log', () => {
  it('writes the guard’s line for a refusal, with identifiers and the reason only', () => {
    const logger = { info: vi.fn(), debug: vi.fn() };
    const decisions = new ContractDecisions({}, logger);

    expect(() => {
      decisions.require(caller, 'contract:edit', 'c1');
    }).toThrow(expect.objectContaining({ status: 403 }) as Error);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        principalId: 'u1',
        permission: 'contract:edit',
        resourceType: 'contract',
        resourceId: 'c1',
        effect: 'deny',
        reason: 'NOT_PERMITTED',
      },
      'Authorization decision',
    );
  });
});
