import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ProjectNotFoundError } from '../site.errors.js';
import { MinutesService, type MinutesDependencies } from './minutes.service.js';

/** A company with no place that takes part, as the database answers it. */
const noPlace = {
  select: () => ({ from: () => ({ where: () => Promise.resolve([]) }) }),
} as unknown as TenantTransaction;

describe('reading minutes', () => {
  // The permission check of the route refuses such a person first. This one holds where the
  // company stopped taking part after the session took its picture of the person.
  it('looks_for_nothing_for_a_company_that_takes_no_part', async () => {
    const latest = vi.fn();
    const service = new MinutesService({
      database: {
        withScope: (_scope: unknown, work: (tx: TenantTransaction) => unknown) => work(noPlace),
      },
      settings: { projectExists: () => Promise.resolve(true) },
      minutes: { latest },
    } as unknown as MinutesDependencies);

    await expect(
      service.latest({ orgId: 'org', tenantId: 'tenant' } as Principal, 'project'),
    ).rejects.toBeInstanceOf(ProjectNotFoundError);
    expect(latest).not.toHaveBeenCalled();
  });
});
