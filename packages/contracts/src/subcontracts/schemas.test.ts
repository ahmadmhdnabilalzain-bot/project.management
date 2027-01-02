import { describe, expect, it } from 'vitest';
import {
  answerBackChargeSchema,
  raiseBackChargeSchema,
  subcontractTermsSchema,
} from './schemas.js';
import { BACK_CHARGE_STATUSES, backChargeAllows } from './values.js';

const terms = { pricing: 'lump_sum', scope: 'Facade', payWhenPaid: false };
const charge = {
  cause: 'Damaged kerbs',
  evidence: 'NCR-7 and photos of 3 May',
  costedBasis: '12 m replaced at the subcontract rate',
  amountMinor: 250_000,
  currency: 'AED',
};
const answer = { answeredOn: '2026-05-10', note: 'By letter' };

describe('subcontract terms', () => {
  it('needs a long-stop period exactly when payment waits for the client', () => {
    expect(subcontractTermsSchema.safeParse(terms).success).toBe(true);
    expect(subcontractTermsSchema.safeParse({ ...terms, payWhenPaid: true }).success).toBe(false);
    expect(
      subcontractTermsSchema.safeParse({ ...terms, payWhenPaid: true, longStopDays: 90 }).success,
    ).toBe(true);
    expect(subcontractTermsSchema.safeParse({ ...terms, longStopDays: 90 }).success).toBe(false);
  });

  it('defaults no response window', () => {
    expect(subcontractTermsSchema.parse(terms)).not.toHaveProperty('backChargeResponseDays');
  });
});

describe('a back-charge', () => {
  it('needs its cause, evidence, costed basis and a positive amount', () => {
    expect(raiseBackChargeSchema.safeParse(charge).success).toBe(true);
    for (const missing of ['cause', 'evidence', 'costedBasis', 'amountMinor', 'currency']) {
      const body = { ...charge, [missing]: undefined };
      expect(raiseBackChargeSchema.safeParse(body).success, missing).toBe(false);
    }
    expect(raiseBackChargeSchema.safeParse({ ...charge, amountMinor: 0 }).success).toBe(false);
    expect(raiseBackChargeSchema.safeParse({ ...charge, amountMinor: 1.5 }).success).toBe(false);
    expect(raiseBackChargeSchema.safeParse({ ...charge, cause: '   ' }).success).toBe(false);
  });

  it('states the agreed amount exactly when it was agreed', () => {
    const agreed = { ...answer, status: 'agreed' };
    expect(answerBackChargeSchema.safeParse(agreed).success).toBe(false);
    expect(answerBackChargeSchema.safeParse({ ...agreed, agreedAmountMinor: 1 }).success).toBe(
      true,
    );
    const disputed = { ...answer, status: 'disputed' };
    expect(answerBackChargeSchema.safeParse(disputed).success).toBe(true);
    expect(answerBackChargeSchema.safeParse({ ...disputed, agreedAmountMinor: 1 }).success).toBe(
      false,
    );
  });

  it('allows no step once it is agreed or withdrawn', () => {
    for (const step of ['change', 'notify', 'answer', 'withdraw'] as const) {
      expect(backChargeAllows(step, 'agreed'), step).toBe(false);
      expect(backChargeAllows(step, 'withdrawn'), step).toBe(false);
    }
    expect(BACK_CHARGE_STATUSES.filter((s) => backChargeAllows('change', s))).toEqual(['raised']);
  });
});
