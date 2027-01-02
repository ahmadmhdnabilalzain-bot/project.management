import { describe, expect, it } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { RefreshRequirementsInput } from './authority-requirement.generator.js';
import { RefreshAuthorityRequirementsJob } from './refresh-requirements.job.js';

const INPUT: RefreshRequirementsInput = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  projectId: '22222222-2222-4222-8222-222222222222',
  jurisdiction: { level: 'emirate', emirate: 'dubai' },
  attributes: {},
  organisationsByPartyType: {},
};
const RESULT = {
  inserted: 3,
  updated: 0,
  withdrawn: 0,
  flagged: 0,
  reinstated: 0,
  rulesInForce: 3,
  withdrawalSkipped: false,
};
const NOBODY = { lapseMoved: () => Promise.resolve() };

describe('RefreshAuthorityRequirementsJob', () => {
  it('runs_the_generator_in_a_transaction_scoped_to_the_tenant_and_project', async () => {
    const scopes: RequestScope[] = [];
    const tx = createStub<TenantTransaction>({});
    const database: Pick<Database, 'withScope'> = {
      withScope: (scope, fn) => {
        scopes.push(scope);
        return fn(tx);
      },
    };
    const seen: unknown[] = [];
    const generator = {
      refresh: async (
        transaction: TenantTransaction,
        input: RefreshRequirementsInput,
        onMoved?: (ids: readonly string[]) => Promise<void>,
      ) => {
        seen.push(transaction, input);
        await onMoved?.(['row-1']);
        return RESULT;
      },
    };
    const job = new RefreshAuthorityRequirementsJob(database, generator, {
      lapseMoved: (transaction, projectId, ids, actorId) => {
        seen.push(transaction, projectId, ids, actorId);
        return Promise.resolve();
      },
    });

    const scope: RequestScope = { tenantId: INPUT.tenantId, projectId: INPUT.projectId };
    await expect(job.run(INPUT, { userId: 'user-1', scope })).resolves.toEqual(RESULT);
    // The asker's own scope, so that the engine knows the company.
    expect(scopes[0]).toBe(scope);
    // In the same transaction as the rows, so a change and the lapse commit together.
    expect(seen).toEqual([tx, INPUT, tx, INPUT.projectId, ['row-1'], 'user-1']);
  });

  it('lets_a_generator_failure_reach_the_caller_so_the_transaction_rolls_back', async () => {
    const database: Pick<Database, 'withScope'> = {
      withScope: (_scope, fn) => fn(createStub<TenantTransaction>({})),
    };
    const job = new RefreshAuthorityRequirementsJob(
      database,
      { refresh: () => Promise.reject(new Error('PROJECT_CODE_MISSING')) },
      NOBODY,
    );
    await expect(job.run(INPUT)).rejects.toThrow('PROJECT_CODE_MISSING');
  });
});
