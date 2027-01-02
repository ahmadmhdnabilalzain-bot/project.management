import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  accruedDelayDamages,
  CertificateError,
  type ValuationInput,
  valueCertificate,
} from './index.js';

/** AED to fils. */
const aed = (dirhams: number) => BigInt(Math.round(dirhams * 100));
/** A quantity of one item, in ten-thousandths. */
const ONE = 10_000n;
const lumpOf = (value: number) => [{ quantityE4: ONE, rateMinor: aed(value) }];

/** Spec 05 section 6.3, vector 1. */
const VECTOR_1: ValuationInput = {
  contractSumMinor: aed(10_000_000),
  approvedVariationsMinor: aed(300_000),
  measured: lumpOf(4_200_000),
  lumpSums: [],
  materialsOnSite: { verifiedInvoicesMinor: aed(500_000), rateBp: 7500 },
  variationsValuedMinor: aed(300_000),
  otherAdditionsMinor: 0n,
  retention: { rateBp: 1000, capBp: 500 },
  advance: { paidMinor: aed(1_000_000), recovery: { method: 'pro_rata' } },
  backChargesMinor: aed(20_000),
  otherDeductionsMinor: 0n,
  previouslyCertifiedMinor: aed(2_500_000),
};

/** A contract with nothing but measured work, to move one figure at a time. */
const bare = (gross: number, changes: Partial<ValuationInput> = {}): ValuationInput => ({
  ...VECTOR_1,
  measured: lumpOf(gross),
  materialsOnSite: null,
  variationsValuedMinor: 0n,
  backChargesMinor: 0n,
  previouslyCertifiedMinor: 0n,
  ...changes,
});

const refusal = (input: ValuationInput) => {
  try {
    valueCertificate(input);
  } catch (error) {
    if (error instanceof CertificateError) return error.code;
    throw error;
  }
  return 'accepted';
};

describe('the golden vectors of spec 05', () => {
  it('vector 1: a normal valuation, retention below its cap', () => {
    expect(valueCertificate(VECTOR_1)).toEqual({
      adjustedSumMinor: aed(10_300_000),
      measuredMinor: aed(4_200_000),
      materialsMinor: aed(375_000),
      grossMinor: aed(4_875_000),
      retentionMinor: aed(487_500),
      advanceRecoveredMinor: aed(473_300.97),
      advanceOutstandingMinor: aed(526_699.03),
      netValuationMinor: aed(3_894_199.03),
      netThisPeriodMinor: aed(1_394_199.03),
    });
  });

  it('vector 2: the retention cap binds', () => {
    const value = valueCertificate(bare(9_000_000));
    expect(value.retentionMinor).toBe(aed(515_000));
    expect(value.advanceRecoveredMinor).toBe(aed(873_786.41));
  });

  it('vector 3: the advance guarantee after vector 1', () => {
    expect(valueCertificate(VECTOR_1).advanceOutstandingMinor).toBe(aed(526_699.03));
  });

  it('vector 4: delay damages stop at their cap', () => {
    const adjustedSumMinor = aed(10_300_000);
    const terms = { perDayMinor: aed(10_000), capBp: 1000, adjustedSumMinor };
    expect(accruedDelayDamages({ ...terms, daysLate: 12 })).toBe(aed(120_000));
    expect(accruedDelayDamages({ ...terms, daysLate: 500 })).toBe(aed(1_030_000));
    expect(accruedDelayDamages({ ...terms, capBp: null, daysLate: 500 })).toBe(aed(5_000_000));
  });
});

describe('delay damages', () => {
  const terms = { perDayMinor: 1n, capBp: null, adjustedSumMinor: 1n };

  it.each([
    ['NOT_WHOLE', 1.5],
    ['NEGATIVE', -1],
  ])('refuses days late: %s', (code, daysLate) => {
    expect(() => accruedDelayDamages({ ...terms, daysLate })).toThrow(`${code}: days late`);
  });
});

describe('measured work', () => {
  it('rounds each line half-up to a whole fils, then adds', () => {
    // 0.5 fils on each of two lines: rounded apart they make 2, rounded together 1.
    const half = { quantityE4: 5_000n, rateMinor: 1n };
    expect(valueCertificate(bare(0, { measured: [half, half] })).measuredMinor).toBe(2n);
    const under = { quantityE4: 4_999n, rateMinor: 1n };
    expect(valueCertificate(bare(0, { measured: [under] })).measuredMinor).toBe(0n);
  });

  it('values a lump sum at its percentage complete', () => {
    const value = valueCertificate(bare(0, { lumpSums: [{ valueMinor: 333n, completeBp: 5000 }] }));
    expect(value.measuredMinor).toBe(167n);
  });
});

describe('retention', () => {
  it('has no cap where the contract states none, and another base where it states one', () => {
    const open = bare(9_000_000, { retention: { rateBp: 1000, capBp: null } });
    expect(valueCertificate(open).retentionMinor).toBe(aed(900_000));
    const base = bare(9_000_000, {
      retention: { rateBp: 1000, capBp: null, baseMinor: aed(1_000) },
    });
    expect(valueCertificate(base).retentionMinor).toBe(aed(100));
  });

  it('is nothing where the contract keeps none', () => {
    expect(valueCertificate(bare(100, { retention: null })).retentionMinor).toBe(0n);
  });
});

describe('advance recovery, linear between two thresholds', () => {
  const linear = (gross: number) =>
    valueCertificate(
      bare(gross, {
        advance: {
          paidMinor: aed(1_000_000),
          // Of 10,300,000: starts at 1,030,000 and is complete at 8,240,000.
          recovery: { method: 'linear', startBp: 1000, endBp: 8000 },
        },
      }),
    ).advanceRecoveredMinor;

  it('is nothing up to the start, all of it from the end, and in proportion between', () => {
    expect(linear(1_030_000)).toBe(0n);
    expect(linear(500)).toBe(0n);
    expect(linear(4_635_000)).toBe(aed(500_000));
    expect(linear(8_240_000)).toBe(aed(1_000_000));
    expect(linear(9_999_999)).toBe(aed(1_000_000));
  });

  it('rounds the recovered share half-up to a whole fils', () => {
    // 1,000,000 x (2,000,000 - 1,030,000) / 7,210,000 = 134,535.3675...
    expect(linear(2_000_000)).toBe(aed(134_535.37));
    // 1,000,000 x (3,000,000 - 1,030,000) / 7,210,000 = 273,231.6227...
    expect(linear(3_000_000)).toBe(aed(273_231.62));
  });

  it('is refused unless the end is above the start', () => {
    for (const endBp of [1000, 999]) {
      const recovery = { method: 'linear', startBp: 1000, endBp } as const;
      expect(refusal(bare(1, { advance: { paidMinor: 1n, recovery } }))).toBe('ADVANCE_THRESHOLDS');
    }
  });

  it('is nothing where no advance was paid', () => {
    expect(valueCertificate(bare(5_000_000, { advance: null })).advanceRecoveredMinor).toBe(0n);
  });
});

describe('a certificate after one that came out below nothing', () => {
  const figures = (gross: number, previouslyCertifiedMinor: bigint) =>
    valueCertificate(
      bare(gross, {
        retention: null,
        advance: null,
        backChargesMinor: aed(100_200),
        previouslyCertifiedMinor,
      }),
    );

  it('carries the negative total forward and pays it back', () => {
    const first = figures(100_000, 0n);
    expect(first.netValuationMinor).toBe(aed(-200));
    const next = figures(500_000, first.netValuationMinor);
    expect(next.netValuationMinor).toBe(aed(399_800));
    expect(next.netThisPeriodMinor).toBe(aed(400_000));
  });
});

describe('what is refused', () => {
  it.each<[string, Partial<ValuationInput>]>([
    ['NEGATIVE', { measured: [{ quantityE4: -1n, rateMinor: 1n }] }],
    ['NEGATIVE', { measured: [{ quantityE4: 1n, rateMinor: -1n }] }],
    ['NEGATIVE', { lumpSums: [{ valueMinor: -1n, completeBp: 1 }] }],
    ['NEGATIVE', { materialsOnSite: { verifiedInvoicesMinor: -1n, rateBp: 1 } }],
    ['NEGATIVE', { advance: { paidMinor: -1n, recovery: { method: 'pro_rata' } } }],
    ['NEGATIVE', { retention: { rateBp: 1, capBp: null, baseMinor: -1n } }],
    ['NEGATIVE', { backChargesMinor: -1n }],
    ['NEGATIVE', { otherDeductionsMinor: -1n }],
    ['RATE', { lumpSums: [{ valueMinor: 1n, completeBp: 10_001 }] }],
    ['RATE', { retention: { rateBp: 10_001, capBp: null } }],
    ['RATE', { retention: { rateBp: 1, capBp: -1 } }],
    ['RATE', { materialsOnSite: { verifiedInvoicesMinor: 1n, rateBp: 0.5 } }],
    ['RATE', { advance: { paidMinor: 1n, recovery: { method: 'linear', startBp: -1, endBp: 5 } } }],
    ['CONTRACT_SUM', { contractSumMinor: 0n, approvedVariationsMinor: 0n }],
    ['GROSS_NEGATIVE', { measured: [], materialsOnSite: null, otherAdditionsMinor: aed(-400_000) }],
  ])('%s', (code, changes) => {
    expect(refusal({ ...VECTOR_1, ...changes })).toBe(code);
  });

  it('takes an omission and a downward adjustment, which are negative by nature', () => {
    const omitted = bare(1_000, {
      approvedVariationsMinor: aed(-100),
      variationsValuedMinor: aed(-100),
      otherAdditionsMinor: aed(-50),
    });
    expect(valueCertificate(omitted).grossMinor).toBe(aed(850));
  });

  it('names no amount in the refusal', () => {
    expect(() => valueCertificate({ ...VECTOR_1, backChargesMinor: -987_654n })).toThrow(
      /^NEGATIVE: back-charges$/,
    );
  });
});

describe('over any valuation', () => {
  const money = fc.bigInt({ min: 0n, max: 10n ** 13n });
  const rate = fc.integer({ min: 0, max: 10_000 });

  it('keeps retention under its cap and recovery within the advance', () => {
    fc.assert(
      fc.property(money, money, rate, rate, rate, rate, (gross, paid, ret, cap, start, end) => {
        const recovery =
          end > start
            ? ({ method: 'linear', startBp: start, endBp: end } as const)
            : ({ method: 'pro_rata' } as const);
        const value = valueCertificate({
          ...VECTOR_1,
          measured: [{ quantityE4: ONE, rateMinor: gross }],
          retention: { rateBp: ret, capBp: cap },
          advance: { paidMinor: paid, recovery },
        });
        const limit = (value.adjustedSumMinor * BigInt(cap) + 5_000n) / 10_000n;
        expect(value.retentionMinor <= limit).toBe(true);
        expect(value.advanceRecoveredMinor >= 0n).toBe(true);
        expect(value.advanceRecoveredMinor <= paid).toBe(true);
        expect(value.netThisPeriodMinor).toBe(
          value.netValuationMinor - VECTOR_1.previouslyCertifiedMinor,
        );
      }),
    );
  });
});
