import { describe, expect, it } from 'vitest';
import { createMoneyTermSchema, createNoticeSchema, createTermSchema } from './schemas.js';
import { MONEY_TERM_KEYS, TERM_KEYS } from './values.js';

const term = { effectiveFrom: '2027-01-01', clause: '20.1' };

describe('contract terms', () => {
  it('takes days for a period and text for a wording, never the other way round', () => {
    const parse = (body: object) => createTermSchema.safeParse({ ...term, ...body }).success;
    expect(parse({ key: 'payment_period_days', days: 56 })).toBe(true);
    expect(parse({ key: 'payment_period_days', text: 'eight weeks' })).toBe(false);
    expect(parse({ key: 'governing_law', text: 'Laws of the Emirate of Dubai' })).toBe(true);
    expect(parse({ key: 'governing_law', days: 3 })).toBe(false);
    expect(parse({ key: 'governing_law', days: 3, text: 'Dubai' })).toBe(false);
    expect(parse({ key: 'payment_due_basis', text: 'certificate_date' })).toBe(true);
    expect(parse({ key: 'payment_due_basis', text: 'when convenient' })).toBe(false);
  });

  it('refuses an amount in any wording every party reads', () => {
    const body = { ...term, key: 'governing_law', text: 'retention of AED 5,000' };
    expect(createTermSchema.safeParse(body).success).toBe(false);
  });

  it('takes a rate or an amount with its currency, as the key says', () => {
    const parse = (body: object) => createMoneyTermSchema.safeParse({ ...term, ...body }).success;
    expect(parse({ key: 'retention_rate', basisPoints: 500 })).toBe(true);
    expect(parse({ key: 'retention_rate', amountMinor: 5, currency: 'AED' })).toBe(false);
    expect(parse({ key: 'delay_damages_per_day', amountMinor: 5, currency: 'AED' })).toBe(true);
    expect(parse({ key: 'delay_damages_per_day', amountMinor: 5 })).toBe(false);
    expect(parse({ key: 'delay_damages_per_day', basisPoints: 5 })).toBe(false);
  });

  it('keeps every money key out of the terms every party reads', () => {
    expect(TERM_KEYS.filter((key) => (MONEY_TERM_KEYS as readonly string[]).includes(key))).toEqual(
      [],
    );
  });

  it('refuses a notice served on the same company twice', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const notice = {
      contractId: id,
      kind: 'claim',
      subject: 'Late access to the basement',
      clause: '20.1',
      servedOn: '2027-01-04',
      servedTo: [id, id],
    };
    expect(createNoticeSchema.safeParse(notice).success).toBe(false);
    expect(createNoticeSchema.safeParse({ ...notice, servedTo: [id] }).success).toBe(true);
  });
});
