import { describe, expect, it } from 'vitest';
import { redactedMoneyError } from './commercial-terms.errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { TermsCaller } from './commercial-terms.decisions.js';
import { TermsService } from './terms.service.js';

/** What the driver throws: the statement and its parameters, the amount among them. */
const driverError = Object.assign(new Error('Failed query: insert … params: 987654321377'), {
  code: '23514',
  params: [987_654_321_377n],
});

describe('a money statement that fails', () => {
  it('is reported by its code alone', () => {
    const error = redactedMoneyError(driverError);
    expect(error.message).toContain('23514');
    expect(Object.keys(error)).toEqual([]);
    expect(error.cause).toBeUndefined();
    expect(error.message).not.toContain('987654321377');
  });

  it('leaves the service without its parameters', async () => {
    const service = new TermsService({
      decisions: {
        may: () => true,
        require: () => Promise.resolve(),
        standing: () => Promise.resolve({ participantIds: new Set(['a']), moneySide: true }),
      },
      audit: { record: () => Promise.reject(new Error('Nothing is audited.')) },
      moneyGuard: { checkAll: () => undefined },
      clock: { now: () => new Date('2027-01-02T08:00:00Z') },
    });
    const failing = {
      insert: () => ({ values: () => Promise.reject(driverError) }),
    } as unknown as TenantTransaction;
    const caller = { projectId: 'p', participantId: 'a', principal: {} } as TermsCaller;
    const term = {
      key: 'delay_damages_per_day',
      amountMinor: 987_654_321_377,
      currency: 'AED',
      effectiveFrom: '2027-01-01',
      clause: '8.8',
    } as const;

    const refused = service.createMoney(failing, caller, 'c', term);

    await expect(refused).rejects.toThrow(/^The term could not be stored \(23514\)\.$/u);
  });
});
