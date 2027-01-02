/**
 * The service's own walls, ahead of the database's and the wire schema's: a party off the money
 * side keeps no checklist, and a title is guarded before any row is touched.
 */
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { TermsCaller } from './commercial-terms.decisions.js';
import { MobilisationService } from './mobilisation.service.js';

const untouched = new Proxy<object>(
  {},
  {
    get: () => {
      throw new Error('The database was reached.');
    },
  },
) as unknown as TenantTransaction;

const caller = { projectId: 'p', participantId: 'a' } as TermsCaller;
const GUARDED = new Error('The title was guarded.');

const service = (moneySide: boolean) =>
  new MobilisationService({
    decisions: {
      may: () => true,
      require: () => Promise.resolve(),
      standing: () => Promise.resolve({ participantIds: new Set(['a']), moneySide }),
    },
    audit: { record: () => Promise.reject(new Error('Nothing is audited.')) },
    moneyGuard: {
      checkAll: () => {
        throw GUARDED;
      },
    },
    clock: { now: () => new Date('2027-01-02T08:00:00Z') },
  });

const item = { kind: 'hoarding', title: 'Hoarding', dueOn: '2027-01-01' } as const;
const ref = { contractId: 'c', itemId: 'i', rowVersion: 1 };
const move = { dueOn: '2027-01-01', doneOn: null, withdrawn: false };

describe('the mobilisation checklist', () => {
  it('is not kept by a party off the money side, whatever its permissions', async () => {
    const off = service(false);
    await expect(off.create(untouched, caller, 'c', item)).rejects.toMatchObject({ status: 403 });
    await expect(off.update(untouched, caller, ref, move)).rejects.toMatchObject({ status: 403 });
  });

  it('guards the title before it writes', async () => {
    await expect(service(true).create(untouched, caller, 'c', item)).rejects.toBe(GUARDED);
  });
});
