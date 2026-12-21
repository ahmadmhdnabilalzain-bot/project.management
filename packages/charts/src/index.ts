// The package's single entry point (Standards §2). Import from `@pm/charts`, never from a file inside it.
export { AreaChart, LineChart, type CartesianChartProps } from './cartesian-chart.js';
export { BarChart, type BarChartProps } from './bar-chart.js';
export type { BarCategory, BarSeriesInput } from './bar-model.js';
export {
  SCurveChart,
  type SCurveChartProps,
  type SCurveForecast,
  type SCurveLabels,
  type SCurvePoint,
} from './s-curve-chart.js';
export { ChartDataError, type ChartErrorCode } from './errors.js';
export { createChartFormatters, type ChartFormatterOptions } from './format.js';
export { MAX_SERIES } from './series-style.js';
export type {
  ChartFormatters,
  ChartLabels,
  ChartSizing,
  Direction,
  MarkerShape,
  Point,
  SeriesInput,
  TimeAxisDirection,
  XKind,
  XValue,
} from './types.js';
