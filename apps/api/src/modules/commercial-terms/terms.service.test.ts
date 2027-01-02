/**
 * A party that holds every permission but is not on the money side of the contract. Row security
 * stops it too (see the session test); the service must refuse it before any row is touched.
 */
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { TermsCaller } from './commercial-terms.decisions.js';
import { TermsService } from './terms.service.js';

const untouched = new Proxy<object>(
  {},
  {
    get: () => {
      throw new Error('The database was reached.');
    },
  },
) as unknown as TenantTransaction;

const caller = { projectId: 'p', participantId: 'a' } as TermsCaller;

const service = (moneySide: boolean) =>
  new TermsService({
    decisions: {
      may: () => true,
      require: () => Promise.resolve(),
      standing: () => Promise.resolve({ participantIds: new Set(['a']), moneySide }),
    },
    audit: { record: () => Promise.reject(new Error('Nothing is audited.')) },
    moneyGuard: { checkAll: () => undefined },
    clock: { now: () => new Date('2027-01-02T08:00:00Z') },
  });

const forbidden = { status: 403 };
const term = { key: 'payment_period_days', days: 28, effectiveFrom: '2027-01-01', clause: '14' };
const rate = { key: 'retention_rate', basisPoints: 500, effectiveFrom: '2027-01-01', clause: '14' };

describe('a party off the money side', () => {
  it('states no term and no rate, whatever its permissions', async () => {
    const off = service(false);
    await expect(off.create(untouched, caller, 'c', term as never)).rejects.toMatchObject(
      forbidden,
    );
    await expect(off.createMoney(untouched, caller, 'c', rate as never)).rejects.toMatchObject(
      forbidden,
    );
  });

  it('reads no rate and no amount, whatever its permissions', async () => {
    await expect(service(false).listMoney(untouched, caller, 'c')).rejects.toMatchObject(forbidden);
  });
});
