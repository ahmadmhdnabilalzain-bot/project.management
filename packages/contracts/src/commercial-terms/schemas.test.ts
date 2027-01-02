import { describe, expect, it } from 'vitest';
import {
  createContractEventSchema,
  createMoneyTermSchema,
  createNoticeSchema,
  createTermSchema,
} from './schemas.js';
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

  it.each([
    'retention 10% of each certificate',
    'retention 10 ％',
    'five per cent retention',
    'a percentage of the value',
    'damages of 50 basis points',
    'margin 25bps',
    'استقطاع ١٠٪',
    'خمسة بالمئة',
    'عشرة في المائة',
    'عشرة بالمئه',
    'عشرة بالمِئة',
    'عشرة بالمـئة',
    'خمسة في  المية',
    'five per  cent',
    'five per\u200ccent',
    'five per\u200ecent',
    'five\u200bpercent',
    '5pct',
    '10 percentª',
    '10 percent™',
    '5 bpsª',
    '5percent',
    '250bps',
    '3 ‰',
    '3 ؉',
    'ｐｅｒｃｅｎｔ of value',
  ])('refuses the rate in %j wherever every party reads', (text) => {
    expect(createTermSchema.safeParse({ ...term, key: 'governing_law', text }).success).toBe(false);
    expect(
      createTermSchema.safeParse({ ...term, key: 'payment_period_days', days: 5, clause: text })
        .success,
    ).toBe(false);
    expect(
      createContractEventSchema.safeParse({ kind: 'commencement', on: '2027-01-04', note: text })
        .success,
    ).toBe(false);
  });

  it.each(['DIAC, Dubai', 'clause 20.1 (b)', 'the bp station', 'the supercentre', 'بالمائدة'])(
    'takes %j, which says no rate',
    (text) => {
      expect(createTermSchema.safeParse({ ...term, key: 'dispute_forum', text }).success).toBe(
        true,
      );
    },
  );

  it('takes a clause number and a plain wording', () => {
    const body = { ...term, key: 'dispute_forum', text: 'DIAC, Dubai', clause: '20.1 (b)' };
    expect(createTermSchema.safeParse(body).success).toBe(true);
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
