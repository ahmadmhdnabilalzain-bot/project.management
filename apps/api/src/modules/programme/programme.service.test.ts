import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ProgrammeService, type ProgrammeDeps } from './programme.service.js';

/** The policy refuses a suspended party at the route; the service refuses it again by itself. */
const readOnly = new ProgrammeService({
  participants: { participation: () => Promise.resolve('read') },
  // Nothing else may be reached.
} as unknown as ProgrammeDeps);

const tx = {} as unknown as TenantTransaction;
const caller = { tenantId: 't', userId: 'u', orgId: 'o' };

describe('a company that may only read', () => {
  it.each([
    ['start', () => readOnly.create(tx, caller, 'p', { projectStart: '2027-01-04' })],
    ['change', () => readOnly.change(tx, caller, 'p', 1, {})],
  ])('may not %s the programme', async (_name, write) => {
    await expect(write()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
