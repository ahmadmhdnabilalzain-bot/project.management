import { buildCartesianModel, type PlotSeries } from './cartesian-model.js';
import { CartesianSvg } from './cartesian-svg.js';
import { ChartFigure, type ChartFigureProps } from './chart-figure.js';
import { ChartSvg } from './chart-svg.js';
import { prepareSeries, type PreparedSeries } from './prepare.js';
import { seriesStyle } from './series-style.js';
import { cartesianTable, type TableModel } from './table-model.js';
import type {
  ChartFormatters,
  ChartLabels,
  ChartSizing,
  Direction,
  SeriesInput,
  TimeAxisDirection,
  XKind,
} from './types.js';
import type { LegendEntry } from './legend.js';

/** Props shared by the line and area charts. */
export interface CartesianChartProps extends ChartSizing {
  /** One sentence that says what the chart shows. It names the SVG and heads the table. */
  readonly caption: string;
  readonly labels: ChartLabels;
  readonly formatters: ChartFormatters;
  readonly dir: Direction;
  /** At most six series. Each differs in colour, dash and marker. */
  readonly series: readonly SeriesInput[];
  /** `time` (default) takes `YYYY-MM-DD` dates; `linear` takes numbers. */
  readonly xKind?: XKind;
  readonly timeAxisDirection?: TimeAxisDirection;
  /** Fixed y range. Default is zero up to the largest value. */
  readonly yDomain?: readonly [number, number];
  /** Formats y ticks, end labels, tooltips and the table. Default is the locale number format. */
  readonly formatValue?: (value: number) => string;
  /** A short axis title (unit), drawn horizontally above the y axis. */
  readonly yLabel?: string;
  /** Write the series name at the end of each line. Hidden below 480 px, where the legend remains. */
  readonly directLabels?: boolean;
  readonly defaultTableOpen?: boolean;
}

export interface CartesianFigureProps extends Omit<CartesianChartProps, 'series'> {
  readonly plotSeries: readonly PlotSeries[];
  readonly legend: readonly LegendEntry[];
  readonly table: TableModel;
  readonly markerLines?: readonly { readonly x: number; readonly label: string }[];
}

/** Turns plain input series into styled plot series: the n-th series takes the n-th palette slot. */
export function stylePlotSeries(
  prepared: readonly PreparedSeries[],
  variant: 'line' | 'area',
): readonly PlotSeries[] {
  return prepared.map((s, index) => ({
    ...s,
    style: seriesStyle(index, `series "${s.id}"`),
    fill: variant === 'area',
    step: false,
    markers: 'all',
    endLabel: true,
  }));
}

export function legendFor(plotSeries: readonly PlotSeries[]): readonly LegendEntry[] {
  return plotSeries.map((s) => ({ id: s.id, label: s.label, style: s.style, kind: 'line' }));
}

/** Renders already-styled series. The line, area and S-curve charts all end here. */
export function CartesianFigure(props: CartesianFigureProps) {
  const xKind = props.xKind ?? 'time';
  const formatValue = props.formatValue ?? ((value: number) => props.formatters.number(value));
  const figure: ChartFigureProps = {
    caption: props.caption,
    labels: props.labels,
    legend: props.legend,
    table: props.table,
    dir: props.dir,
    ...(props.defaultTableOpen === undefined ? {} : { defaultTableOpen: props.defaultTableOpen }),
    ...(props.width === undefined ? {} : { width: props.width }),
    ...(props.height === undefined ? {} : { height: props.height }),
    ...(props.aspectRatio === undefined ? {} : { aspectRatio: props.aspectRatio }),
    render: ({ width, height, captionId }) => (
      <ChartSvg width={width} height={height} captionId={captionId}>
        <CartesianSvg
          dir={props.dir}
          model={buildCartesianModel({
            width,
            height,
            dir: props.dir,
            timeAxisDirection: props.timeAxisDirection ?? 'follow-document',
            xKind,
            formatters: props.formatters,
            formatValue,
            series: props.plotSeries,
            markerLines: props.markerLines ?? [],
            ...(props.yDomain === undefined ? {} : { yDomain: props.yDomain }),
            ...(props.yLabel === undefined ? {} : { yLabel: props.yLabel }),
            directLabels: props.directLabels ?? true,
          })}
        />
      </ChartSvg>
    ),
  };
  return <ChartFigure {...figure} />;
}

function PlainCartesianChart(props: CartesianChartProps & { readonly variant: 'line' | 'area' }) {
  const xKind = props.xKind ?? 'time';
  const formatValue = props.formatValue ?? ((value: number) => props.formatters.number(value));
  const prepared = prepareSeries(props.series, xKind);
  const plotSeries = stylePlotSeries(prepared, props.variant);
  return (
    <CartesianFigure
      {...props}
      plotSeries={plotSeries}
      legend={legendFor(plotSeries)}
      table={cartesianTable(prepared, xKind, props.formatters, formatValue, props.labels)}
    />
  );
}

/** One or more series over a time or linear axis. Gaps (`y: null`) break the line. */
export function LineChart(props: CartesianChartProps) {
  return <PlainCartesianChart {...props} variant="line" />;
}

/** Like the line chart, with a light fill down to the axis. The line still carries the meaning. */
export function AreaChart(props: CartesianChartProps) {
  return <PlainCartesianChart {...props} variant="area" />;
}
