import { describe, expect, it } from 'vitest';
import { buildCartesianModel, type CartesianInput, type PlotSeries } from './cartesian-model.js';
import { ChartDataError } from './errors.js';
import { seriesStyle } from './series-style.js';
import { EN } from './test/fixtures.js';

const day = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

const actual: PlotSeries = {
  id: 'actual',
  label: 'Actual',
  points: [
    { x: day('2026-03-06'), y: 12 },
    { x: day('2026-03-13'), y: 27 },
    { x: day('2026-03-20'), y: null },
    { x: day('2026-03-27'), y: 48 },
  ],
  style: seriesStyle(0),
  fill: false,
  step: false,
  markers: 'all',
  endLabel: true,
};

const planned: PlotSeries = {
  ...actual,
  id: 'planned',
  label: 'Planned',
  points: [
    { x: day('2026-03-06'), y: 15 },
    { x: day('2026-03-27'), y: 100 },
  ],
  style: seriesStyle(5),
};

const input = (overrides: Partial<CartesianInput> = {}): CartesianInput => ({
  width: 640,
  height: 320,
  dir: 'ltr',
  timeAxisDirection: 'follow-document',
  xKind: 'time',
  formatters: EN,
  formatValue: (v) => String(v),
  series: [actual, planned],
  markerLines: [],
  yDomain: [0, 100],
  directLabels: true,
  ...overrides,
});

describe('buildCartesianModel layout', () => {
  it('puts the y axis at the left and runs time left to right in a left-to-right document', () => {
    const model = buildCartesianModel(input());
    const [first, second] = model.series[0]?.points ?? [];
    expect(model.yAxisSide).toBe('left');
    expect(first?.x).toBeLessThan(second?.x ?? 0);
    expect(first?.x).toBe(model.plot.left);
  });

  it('mirrors the axes in a right-to-left document: y axis at the right, time right to left', () => {
    const ltr = buildCartesianModel(input());
    const rtl = buildCartesianModel(input({ dir: 'rtl' }));
    expect(rtl.yAxisSide).toBe('right');
    const [first, second] = rtl.series[0]?.points ?? [];
    expect(first?.x).toBeGreaterThan(second?.x ?? 0);
    expect(first?.x).toBe(rtl.plot.right);
    // The plot is the mirror image: its margins swap sides.
    expect(rtl.plot.left).toBe(640 - ltr.plot.right);
    expect(rtl.plot.right).toBe(640 - ltr.plot.left);
  });

  it('keeps time left to right in Arabic when asked, with the y axis where time starts', () => {
    const model = buildCartesianModel(input({ dir: 'rtl', timeAxisDirection: 'ltr' }));
    expect(model.yAxisSide).toBe('left');
    const [first, second] = model.series[0]?.points ?? [];
    expect(first?.x).toBeLessThan(second?.x ?? 0);
  });

  it('names each day once on the date axis, however short the span of the data', () => {
    // A project in its first days: d3 would tick every few hours, and each tick prints its date.
    const spans = [
      ['2027-01-01'],
      ['2027-01-01', '2027-01-02'],
      ['2027-01-01', '2027-01-04'],
      ['2027-01-01', '2027-03-26'],
    ];
    for (const dates of spans) {
      const series = { ...actual, points: dates.map((date) => ({ x: day(date), y: 4 })) };
      const model = buildCartesianModel(input({ width: 1120, series: [series] }));
      const labels = model.xTicks.map((tick) => tick.label);
      expect(labels.length, dates.join(' to ')).toBeGreaterThanOrEqual(2);
      expect(labels, dates.join(' to ')).toEqual([...new Set(labels)]);
    }
  });

  it('puts direct labels at the end of the lines, on the far side from the y axis', () => {
    const ltr = buildCartesianModel(input());
    expect(ltr.series[1]?.endLabel?.x).toBeGreaterThan(ltr.plot.right);
    const rtl = buildCartesianModel(input({ dir: 'rtl' }));
    expect(rtl.series[1]?.endLabel?.x).toBeLessThan(rtl.plot.left);
  });

  it('drops direct labels on a narrow chart, where the legend remains', () => {
    const model = buildCartesianModel(input({ width: 360 }));
    expect(model.series.every((s) => s.endLabel === null)).toBe(true);
  });

  it('drops direct labels when asked to', () => {
    const model = buildCartesianModel(input({ directLabels: false }));
    expect(model.series.every((s) => s.endLabel === null)).toBe(true);
  });

  it('keeps end labels of series that finish at the same height apart', () => {
    const twin: PlotSeries = { ...planned, id: 'twin', label: 'Twin', style: seriesStyle(2) };
    const model = buildCartesianModel(input({ series: [planned, twin] }));
    const [a, b] = model.series.map((s) => s.endLabel?.y ?? 0);
    expect(Math.abs((a ?? 0) - (b ?? 0))).toBeGreaterThanOrEqual(14);
  });
});

describe('buildCartesianModel data', () => {
  it('breaks the line at a missing value instead of drawing it as zero', () => {
    const model = buildCartesianModel(input());
    const path = model.series[0]?.line ?? '';
    expect(path.match(/M/g)).toHaveLength(2);
    expect(model.series[0]?.points).toHaveLength(3);
  });

  it('keeps higher values higher on the screen', () => {
    const model = buildCartesianModel(input());
    const points = model.series[0]?.points ?? [];
    expect((points[0]?.y ?? 0) > (points[1]?.y ?? 0)).toBe(true);
  });

  it('holds a step series flat until the next date, then jumps', () => {
    const model = buildCartesianModel(input({ series: [{ ...planned, step: true }] }));
    const coordinates = [...(model.series[0]?.line ?? '').matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(
      (m) => [Number(m[1]), Number(m[2])] as const,
    );
    expect(coordinates).toHaveLength(3);
    expect(coordinates[1]?.[1]).toBe(coordinates[0]?.[1]); // flat to the next date
    expect(coordinates[2]?.[0]).toBe(coordinates[1]?.[0]); // then a vertical jump
  });

  it('adds an area only for a filled series, down to the axis', () => {
    const model = buildCartesianModel(input({ series: [{ ...actual, fill: true }, planned] }));
    expect(model.series[0]?.area).toContain('Z');
    expect(model.series[1]?.area).toBeNull();
  });

  it('shows markers on every point, or only the last on a long series', () => {
    const long: PlotSeries = {
      ...planned,
      points: Array.from({ length: 60 }, (_, i) => ({
        x: day('2026-01-01') + i * 86_400_000,
        y: i,
      })),
    };
    expect(buildCartesianModel(input()).series[0]?.points).toHaveLength(3);
    expect(buildCartesianModel(input({ series: [long] })).series[0]?.points).toHaveLength(1);
    expect(
      buildCartesianModel(input({ series: [{ ...planned, markers: 'none' }, actual] })).series[0]
        ?.points,
    ).toHaveLength(0);
  });

  it('formats the y ticks with the supplied formatter and the x ticks as short dates', () => {
    const model = buildCartesianModel(input({ formatValue: (v) => `${v}%` }));
    expect(model.yTicks.map((t) => t.label)).toContain('100%');
    expect(model.xTicks.length).toBeGreaterThanOrEqual(2);
    expect(model.xTicks.every((t) => /Mar|Apr/.test(t.label))).toBe(true);
  });

  it('places a reference line at its date and extends the axis to include it', () => {
    const model = buildCartesianModel(
      input({ markerLines: [{ x: day('2026-04-10'), label: 'Today' }] }),
    );
    expect(model.markerLines[0]?.position).toBeGreaterThan(model.plot.left);
    expect(model.markerLines[0]?.position).toBeLessThanOrEqual(model.plot.right);
  });

  it('widens a single-point series so the scale has a range', () => {
    const single: PlotSeries = { ...planned, points: [{ x: day('2026-03-06'), y: 5 }] };
    const { yDomain: _fixed, ...open } = input({ series: [single] });
    expect(() => buildCartesianModel(open)).not.toThrow();
  });

  it('throws CHART_NO_DATA when nothing has a value', () => {
    const empty: PlotSeries = { ...actual, points: [{ x: day('2026-03-06'), y: null }] };
    expect(() => buildCartesianModel(input({ series: [empty] }))).toThrow(ChartDataError);
  });
});
