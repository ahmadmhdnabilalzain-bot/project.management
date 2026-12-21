import type { PreparedSeries } from './prepare.js';
import type { ChartFormatters, ChartLabels, XKind } from './types.js';

export interface TableModel {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/**
 * The data table alternative: one row per x value across all series, so it carries exactly the
 * numbers the chart draws. A missing value reads as `labels.noValue`, never as zero.
 */
export function cartesianTable(
  series: readonly PreparedSeries[],
  kind: XKind,
  formatters: ChartFormatters,
  formatValue: (value: number) => string,
  labels: Pick<ChartLabels, 'xAxis' | 'noValue'>,
): TableModel {
  const xs = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b);
  const lookups = series.map((s) => new Map(s.points.map((p) => [p.x, p.y])));
  return {
    columns: [labels.xAxis, ...series.map((s) => s.label)],
    rows: xs.map((x) => [
      kind === 'time' ? formatters.fullDate(x) : formatters.number(x),
      ...lookups.map((lookup) => {
        const y = lookup.get(x);
        return y === null || y === undefined ? labels.noValue : formatValue(y);
      }),
    ]),
  };
}
