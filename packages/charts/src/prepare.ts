import { parseCalendarDate } from './calendar-date.js';
import type { PlotPoint } from './cartesian-model.js';
import { ChartDataError } from './errors.js';
import { MAX_SERIES } from './series-style.js';
import type { SeriesInput, XKind, XValue } from './types.js';

export interface PreparedSeries {
  readonly id: string;
  readonly label: string;
  readonly points: readonly PlotPoint[];
}

export function parseX(value: XValue, kind: XKind, context: string): number {
  if (kind === 'time') {
    if (typeof value !== 'string') {
      throw new ChartDataError('CHART_X_KIND_MISMATCH', `${context} is a number on a time axis`);
    }
    return parseCalendarDate(value, context);
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ChartDataError('CHART_X_KIND_MISMATCH', `${context} is not a finite number`);
  }
  return value;
}

/**
 * Validates the series once at the edge and converts x to a number. After this, nothing in the
 * chart can meet a bad date, a duplicate id, an out-of-order point or a NaN.
 */
export function prepareSeries(
  series: readonly SeriesInput[],
  kind: XKind,
): readonly PreparedSeries[] {
  if (series.length > MAX_SERIES) {
    throw new ChartDataError(
      'CHART_TOO_MANY_SERIES',
      `${series.length} series given, at most ${MAX_SERIES} are allowed`,
    );
  }
  const seen = new Set<string>();
  return series.map((s) => {
    if (seen.has(s.id)) {
      throw new ChartDataError('CHART_DUPLICATE_ID', `series id "${s.id}" is used twice`);
    }
    seen.add(s.id);
    let previous = Number.NEGATIVE_INFINITY;
    const points = s.points.map((p, index) => {
      const context = `series "${s.id}" point ${index}`;
      const x = parseX(p.x, kind, context);
      if (x <= previous) {
        throw new ChartDataError(
          'CHART_INVALID_VALUE',
          `${context} is not after the previous point (x must strictly increase)`,
        );
      }
      previous = x;
      if (p.y !== null && !Number.isFinite(p.y)) {
        throw new ChartDataError(
          'CHART_INVALID_VALUE',
          `${context} has a value that is not finite`,
        );
      }
      return { x, y: p.y };
    });
    return { id: s.id, label: s.label, points };
  });
}
