import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ProjectReadOnlyError } from '../site.errors.js';
import { ActionsService, type ActionsDependencies } from './actions.service.js';

/** A company whose only place on the project is suspended, as the database answers it. */
const suspended = {
  select: () => ({
    from: () => ({
      where: () => Promise.resolve([{ status: 'suspended', partyType: 'main_contractor' }]),
    }),
  }),
} as unknown as TenantTransaction;

describe('a step on an action', () => {
  // The route's permission check refuses first. This one holds when the suspension is newer
  // than the session's picture of the person.
  it.each(['reportDone', 'accept', 'sendBack', 'flag'] as const)(
    'is_refused_to_a_suspended_company_before_the_action_is_read: %s',
    async (command) => {
      const find = vi.fn();
      const service = new ActionsService({
        settings: { projectExists: () => Promise.resolve(true) },
        actions: { find },
      } as unknown as ActionsDependencies);

      await expect(
        service.assertMayTake(
          suspended,
          { principal: { orgId: 'org' } as Principal, projectId: 'project', actionId: 'action' },
          command,
        ),
      ).rejects.toBeInstanceOf(ProjectReadOnlyError);
      expect(find).not.toHaveBeenCalled();
    },
  );
});
