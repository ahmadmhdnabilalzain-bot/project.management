import { describe, expect, it } from 'vitest';
import { barChartHeight, buildBarModel, type BarInput } from './bar-model.js';
import { ChartDataError } from './errors.js';

const base: BarInput = {
  width: 480,
  height: barChartHeight(3, 1),
  dir: 'ltr',
  categories: [
    { id: 'a', label: 'Civil' },
    { id: 'b', label: 'Mechanical, electrical and plumbing works package' },
    { id: 'c', label: 'Finishes' },
  ],
  series: [{ id: 'delay', label: 'Delays', values: [10, 40, null] }],
  formatValue: (v) => String(v),
};

describe('buildBarModel', () => {
  it('grows bars to the right from the axis in a left-to-right document, longer for larger values', () => {
    const model = buildBarModel(base);
    const [civil, mep] = model.rows.map((r) => r.bars[0]);
    expect(civil?.x).toBeCloseTo(model.zeroX);
    expect(mep?.width).toBeGreaterThan(civil?.width ?? 0);
    expect(mep?.valueLabel.anchor).toBe('start');
  });

  it('grows bars to the left in a right-to-left document and puts the category labels at the right', () => {
    const ltr = buildBarModel(base);
    const rtl = buildBarModel({ ...base, dir: 'rtl' });
    const bar = rtl.rows[1]?.bars[0];
    expect((bar?.x ?? 0) + (bar?.width ?? 0)).toBeCloseTo(rtl.zeroX);
    expect(rtl.zeroX).toBeGreaterThan(rtl.plot.left);
    expect(rtl.rows[0]?.labelX).toBeGreaterThan(rtl.plot.right);
    expect(ltr.rows[0]?.labelX).toBeLessThan(ltr.plot.left);
    expect(bar?.valueLabel.x).toBeLessThan(bar?.x ?? 0);
  });

  it('draws no bar for a missing value', () => {
    expect(buildBarModel(base).rows[2]?.bars).toHaveLength(0);
  });

  it('shortens a long category label and keeps the full text for the tooltip and the table', () => {
    const row = buildBarModel(base).rows[1];
    expect(row?.label.endsWith('…')).toBe(true);
    expect(row?.fullLabel).toBe('Mechanical, electrical and plumbing works package');
  });

  it('draws a negative value on the other side of zero', () => {
    const model = buildBarModel({
      ...base,
      series: [{ id: 'v', label: 'V', values: [-5, 10, 0] }],
    });
    const negative = model.rows[0]?.bars[0];
    expect((negative?.x ?? 0) + (negative?.width ?? 0)).toBeCloseTo(model.zeroX);
    expect(negative?.valueLabel.anchor).toBe('end');
  });

  it('gives a zero value a hairline bar so it is still visible', () => {
    const model = buildBarModel({ ...base, series: [{ id: 'v', label: 'V', values: [0, 10, 5] }] });
    expect(model.rows[0]?.bars[0]?.width).toBeGreaterThanOrEqual(1);
  });

  it('stacks the series of one category side by side inside its row', () => {
    const model = buildBarModel({
      ...base,
      height: barChartHeight(3, 2),
      series: [
        { id: 'a', label: 'A', values: [1, 2, 3] },
        { id: 'b', label: 'B', values: [3, 2, 1] },
      ],
    });
    const [first, second] = model.rows[0]?.bars ?? [];
    expect(second?.y).toBeGreaterThan((first?.y ?? 0) + (first?.height ?? 0) - 0.001);
  });

  it.each([
    ['no categories', { categories: [], series: [{ id: 'a', label: 'A', values: [] }] }],
    ['only missing values', { series: [{ id: 'a', label: 'A', values: [null, null, null] }] }],
    ['a series of the wrong length', { series: [{ id: 'a', label: 'A', values: [1] }] }],
  ])('rejects %s', (_name, patch) => {
    expect(() => buildBarModel({ ...base, ...patch })).toThrow(ChartDataError);
  });
});
