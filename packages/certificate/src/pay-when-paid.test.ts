import { describe, expect, it } from 'vitest';
import { CertificateError, exceedsSubcontractValue, payableWhenPaid } from './index.js';

const certificate = { netMinor: 1_000_001n, certifiedMinor: 500n, receivedMinor: 300n };

describe('pay-when-paid (R-19, R-20)', () => {
  it('releases everything where the subcontract has none', () => {
    expect(payableWhenPaid({ ...certificate, mode: 'none' })).toEqual({
      payableMinor: 1_000_001n,
      deferredMinor: 0n,
    });
  });

  it('releases in proportion to what the client paid, and defers the rest', () => {
    expect(payableWhenPaid({ ...certificate, mode: 'proportional' })).toEqual({
      payableMinor: 600_001n,
      deferredMinor: 400_000n,
    });
  });

  it('never releases more than was certified, however much was received', () => {
    const over = { ...certificate, receivedMinor: 900n, mode: 'proportional' } as const;
    expect(payableWhenPaid(over).payableMinor).toBe(1_000_001n);
  });

  it('releases a full certificate only when the client certificate is paid in full', () => {
    expect(payableWhenPaid({ ...certificate, mode: 'full' }).payableMinor).toBe(0n);
    const paid = { ...certificate, receivedMinor: 500n, mode: 'full' } as const;
    expect(payableWhenPaid(paid).payableMinor).toBe(1_000_001n);
  });

  it('releases the rest once the long stop date has passed', () => {
    for (const mode of ['full', 'proportional'] as const) {
      const late = { ...certificate, mode, isLongStopPassed: true };
      expect(payableWhenPaid(late).deferredMinor).toBe(0n);
    }
  });

  it('defers everything while the client certificate is not certified', () => {
    for (const mode of ['full', 'proportional'] as const) {
      const none = { ...certificate, mode, certifiedMinor: 0n, receivedMinor: 0n };
      expect(payableWhenPaid(none).payableMinor).toBe(0n);
    }
  });

  it('refuses a negative figure', () => {
    for (const field of ['netMinor', 'certifiedMinor', 'receivedMinor'] as const) {
      expect(() => payableWhenPaid({ ...certificate, mode: 'full', [field]: -1n })).toThrow(
        CertificateError,
      );
    }
  });
});

describe('the ceiling of a subcontract (R-18)', () => {
  const subcontract = { subcontractMinor: 1_000n, approvedVariationsMinor: -100n };

  it('is its value with its approved variations, and reaching it is allowed', () => {
    expect(exceedsSubcontractValue({ ...subcontract, certifiedMinor: 900n })).toBe(false);
    expect(exceedsSubcontractValue({ ...subcontract, certifiedMinor: 901n })).toBe(true);
  });
});
