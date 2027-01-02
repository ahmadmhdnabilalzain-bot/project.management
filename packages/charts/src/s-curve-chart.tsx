import { parseCalendarDate } from './calendar-date.js';
import type { PlotSeries } from './cartesian-model.js';
import { CartesianFigure, legendFor, type CartesianChartProps } from './cartesian-chart.js';
import { ChartDataError } from './errors.js';
import { prepareSeries, type PreparedSeries } from './prepare.js';
import { seriesStyle } from './series-style.js';
import { cartesianTable } from './table-model.js';
import type { ChartLabels, SeriesInput } from './types.js';

export interface SCurvePoint {
  /** The week-ending date, `YYYY-MM-DD`. */
  readonly date: string;
  /** Planned cumulative progress, percent 0 to 100. `null`: no programme, never zero. */
  readonly planned: number | null;
  /** Claimed cumulative progress. `null` after the data date: no value, never zero. */
  readonly actual: number | null;
  /** Certified cumulative progress, drawn as a step. Omit or `null` when there is none. */
  readonly certified?: number | null;
}

export interface SCurveForecast {
  /** The forecast completion date. The method behind it is named by the caller's caption. */
  readonly date: string;
  /** Progress at that date, normally 100. */
  readonly value: number;
}

export interface SCurveLabels extends ChartLabels {
  readonly planned: string;
  readonly actual: string;
  readonly certified: string;
  readonly forecast: string;
  /** The word on the vertical line, for example "Today". */
  readonly today: string;
}

export interface SCurveChartProps extends Omit<
  CartesianChartProps,
  'series' | 'xKind' | 'yDomain' | 'labels' | 'yLabel'
> {
  readonly labels: SCurveLabels;
  readonly points: readonly SCurvePoint[];
  /** Today's calendar date. Drawn as a labelled vertical line, so it is not colour alone. */
  readonly today: string;
  /** Drawn as a dotted continuation from the last actual value to the forecast. */
  readonly forecast?: SCurveForecast | null;
}

const PERCENT_TICK: Intl.NumberFormatOptions = { style: 'percent', maximumFractionDigits: 0 };
const PERCENT_CELL: Intl.NumberFormatOptions = { style: 'percent', maximumFractionDigits: 2 };

function pick(
  points: readonly SCurvePoint[],
  value: (p: SCurvePoint) => number | null | undefined,
): SeriesInput['points'] {
  return points.map((p) => ({ x: p.date, y: value(p) ?? null }));
}

function lastActual(series: PreparedSeries | undefined) {
  return series?.points.filter((p) => p.y !== null).at(-1);
}

/**
 * Planned against actual progress with a "today" line and an optional forecast. Pure presentation:
 * the caller supplies the numbers from the progress module and the caption that states the variance.
 */
export function SCurveChart(props: SCurveChartProps) {
  const { points, labels, formatters } = props;
  const hasCertified = points.some((p) => p.certified !== undefined && p.certified !== null);
  const sources: SeriesInput[] = [
    { id: 'planned', label: labels.planned, points: pick(points, (p) => p.planned) },
    { id: 'actual', label: labels.actual, points: pick(points, (p) => p.actual) },
    ...(hasCertified
      ? [{ id: 'certified', label: labels.certified, points: pick(points, (p) => p.certified) }]
      : []),
  ];
  const prepared = prepareSeries(sources, 'time');
  const forecast = props.forecast ?? null;
  const actual = lastActual(prepared.find((s) => s.id === 'actual'));
  if (forecast && !actual) {
    throw new ChartDataError(
      'CHART_NO_DATA',
      'a forecast needs at least one actual value to start from',
    );
  }

  const forecastX = forecast ? parseCalendarDate(forecast.date, 'forecast date') : null;
  const base = (index: number, id: string) => ({
    style: seriesStyle(index, `series "${id}"`),
    fill: false,
  });
  const find = (id: string): PreparedSeries => {
    const found = prepared.find((s) => s.id === id);
    if (!found) throw new ChartDataError('CHART_NO_DATA', `series "${id}" is missing`);
    return found;
  };
  const plotSeries: PlotSeries[] = [
    { ...find('planned'), ...base(5, 'planned'), step: false, markers: 'last', endLabel: true },
    { ...find('actual'), ...base(0, 'actual'), step: false, markers: 'all', endLabel: true },
  ];
  if (hasCertified) {
    plotSeries.push({
      ...find('certified'),
      ...base(2, 'certified'),
      step: true,
      markers: 'all',
      endLabel: true,
    });
  }
  const tableSeries: PreparedSeries[] = [...prepared];
  if (forecast && actual && forecastX !== null) {
    const forecastPoints = [actual, { x: forecastX, y: forecast.value }];
    plotSeries.push({
      id: 'forecast',
      label: labels.forecast,
      points: forecastPoints,
      fill: false,
      // The forecast continues the actual line: same colour, but dotted and with its own marker.
      style: { ...seriesStyle(0, 'series "forecast"'), dash: '4 4', marker: 'diamond' },
      step: false,
      markers: 'last',
      endLabel: true,
    });
    tableSeries.push({
      id: 'forecast',
      label: labels.forecast,
      points: [{ x: forecastX, y: forecast.value }],
    });
  }

  const percent = (value: number): string => formatters.number(value / 100, PERCENT_TICK);
  const { points: _points, today, forecast: _forecast, ...rest } = props;
  return (
    <CartesianFigure
      {...rest}
      xKind="time"
      yDomain={[0, 100]}
      formatValue={props.formatValue ?? percent}
      plotSeries={plotSeries}
      legend={legendFor(plotSeries)}
      markerLines={[{ x: parseCalendarDate(today, 'today'), label: labels.today }]}
      table={cartesianTable(
        tableSeries,
        'time',
        formatters,
        (value) => formatters.number(value / 100, PERCENT_CELL),
        labels,
      )}
    />
  );
}
