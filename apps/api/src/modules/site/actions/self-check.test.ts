import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { colleagueLookup, selfCheckOf } from './self-check.js';

const person = { tenantId: 't', orgId: 'o', userId: 'u' };
const action = (id: string) => ({
  id,
  projectId: 'p',
  status: 'open' as const,
  assigneeOrgId: 'o',
  checkOrgId: 'o',
});

describe('a company that checks its own actions', () => {
  it('is asked about its colleagues once for all the actions of a project', async () => {
    const actions = {
      reporter: () => Promise.resolve(undefined),
      signedInColleagues: vi.fn(() => Promise.resolve([])),
    };
    const tx = Object.create(null) as TenantTransaction;
    const mayAColleague = colleagueLookup(tx, actions, person);

    for (const id of ['a', 'b', 'c']) {
      const own = await selfCheckOf(tx, actions, person, action(id), mayAColleague);
      expect(own).toEqual({ selfChecked: true, leftToAColleague: false });
    }

    expect(actions.signedInColleagues).toHaveBeenCalledTimes(1);
  });
});
