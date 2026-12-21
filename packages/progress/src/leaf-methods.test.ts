import { describe, expect, it } from 'vitest';
import { type LeafInput, PPM_FULL, computeLeafProgress } from './leaf-methods.js';

const steps = [
  { ordinal: 1, weightBp: 3000 },
  { ordinal: 2, weightBp: 2000 },
  { ordinal: 3, weightBp: 4000 },
  { ordinal: 4, weightBp: 1000 },
];
const quantity = (quantityMilli: number, totalQuantityMilli: number): LeafInput => ({
  method: 'quantity_measured',
  quantityMilli,
  totalQuantityMilli,
});

describe('quantity methods', () => {
  it('is 0% and 100% at the boundaries', () => {
    expect(computeLeafProgress(quantity(0, 5000)).ppm).toBe(0);
    expect(computeLeafProgress(quantity(5000, 5000)).ppm).toBe(PPM_FULL);
  });

  it('caps an over-total quantity at 100% and warns', () => {
    expect(computeLeafProgress(quantity(5001, 5000))).toEqual({
      ppm: PPM_FULL,
      warnings: [
        {
          code: 'PROGRESS_QUANTITY_CAPPED',
          context: { quantityMilli: 5001, totalQuantityMilli: 5000 },
        },
      ],
    });
  });

  it('refuses a zero total, a negative quantity and a float', () => {
    expect(() => computeLeafProgress(quantity(1, 0))).toThrow(/positive/u);
    expect(() => computeLeafProgress(quantity(-1, 10))).toThrow(/negative/u);
    expect(() => computeLeafProgress(quantity(1.5, 10))).toThrow(/safe integer/u);
  });

  it('units_complete takes whole units only', () => {
    const units = (q: number, t: number): LeafInput => ({
      method: 'units_complete',
      quantityMilli: q,
      totalQuantityMilli: t,
    });
    expect(computeLeafProgress(units(18_000, 24_000)).ppm).toBe(750_000);
    expect(() => computeLeafProgress(units(18_500, 24_000))).toThrow(/whole units/u);
    expect(() => computeLeafProgress(units(18_000, 24_500))).toThrow(/whole units/u);
  });
});

describe('milestone_steps', () => {
  const stepInput = (doneOrdinals: number[], sequential = true): LeafInput => ({
    method: 'milestone_steps',
    steps,
    doneOrdinals,
    sequential,
  });

  it('adds the weight of the done steps', () => {
    expect(computeLeafProgress(stepInput([])).ppm).toBe(0);
    expect(computeLeafProgress(stepInput([1, 2])).ppm).toBe(500_000);
    expect(computeLeafProgress(stepInput([1, 2, 3, 4])).ppm).toBe(PPM_FULL);
  });

  it('allows any order when the node is not sequential', () => {
    expect(computeLeafProgress(stepInput([4], false)).ppm).toBe(100_000);
  });

  it('rejects a skipped step on a sequential node and names both steps', () => {
    expect(() => computeLeafProgress(stepInput([1, 2, 4]))).toThrow(
      expect.objectContaining({
        code: 'PROGRESS_STEP_ORDER_INVALID',
        context: { firstOpenOrdinal: 3, tickedOrdinal: 4 },
      }) as Error,
    );
  });

  it('works whatever order the steps arrive in', () => {
    const shuffled = [...steps].reverse();
    const input: LeafInput = {
      method: 'milestone_steps',
      steps: shuffled,
      doneOrdinals: [2, 1],
      sequential: true,
    };
    expect(computeLeafProgress(input).ppm).toBe(500_000);
  });

  it('rejects bad step definitions and bad ticks', () => {
    const base = { method: 'milestone_steps', doneOrdinals: [], sequential: true } as const;
    expect(() => computeLeafProgress({ ...base, steps: [] })).toThrow(/empty/u);
    expect(() =>
      computeLeafProgress({
        ...base,
        steps: [
          { ordinal: 1, weightBp: 0 },
          { ordinal: 2, weightBp: 10_000 },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: 'PROGRESS_WEIGHT_NOT_POSITIVE' }) as Error);
    expect(() =>
      computeLeafProgress({
        ...base,
        steps: [
          { ordinal: 1, weightBp: 5000 },
          { ordinal: 1, weightBp: 5000 },
        ],
      }),
    ).toThrow(/repeat ordinal/u);
    expect(() => computeLeafProgress({ ...base, steps: steps.slice(0, 3) })).toThrow(
      expect.objectContaining({ code: 'PROGRESS_WEIGHT_SUM_INVALID' }) as Error,
    );
    expect(() => computeLeafProgress({ ...base, steps, doneOrdinals: [9] })).toThrow(/not a step/u);
  });
});

describe('manual_percent', () => {
  it('converts basis points to ppm and refuses values outside 0 to 10,000', () => {
    expect(computeLeafProgress({ method: 'manual_percent', manualBp: 0 }).ppm).toBe(0);
    expect(computeLeafProgress({ method: 'manual_percent', manualBp: 10_000 }).ppm).toBe(PPM_FULL);
    expect(() => computeLeafProgress({ method: 'manual_percent', manualBp: 10_001 })).toThrow(
      /between/u,
    );
    expect(() => computeLeafProgress({ method: 'manual_percent', manualBp: 12.5 })).toThrow(
      /safe integer/u,
    );
  });
});
