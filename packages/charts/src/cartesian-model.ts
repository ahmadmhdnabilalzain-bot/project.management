import { scaleLinear, scaleUtc } from 'd3-scale';
import { area as areaShape, curveLinear, curveStepAfter, line as lineShape } from 'd3-shape';
import { ChartDataError } from './errors.js';
import { anchorExtending, spreadLabels, truncateLabel } from './text-layout.js';
import type { ChartFormatters, Direction, SeriesStyle, TimeAxisDirection, XKind } from './types.js';

/** A point with its x already numeric: epoch milliseconds for time, the number itself for linear. */
export interface PlotPoint {
  readonly x: number;
  readonly y: number | null;
}

export type MarkerMode = 'all' | 'last' | 'none';

export interface PlotSeries {
  readonly id: string;
  readonly label: string;
  readonly points: readonly PlotPoint[];
  readonly style: SeriesStyle;
  readonly fill: boolean;
  /** Step-after curve, for a certified quantity that changes on a date. */
  readonly step: boolean;
  readonly markers: MarkerMode;
  readonly endLabel: boolean;
}

/** A vertical reference line, for example "today". */
export interface PlotMarkerLine {
  readonly x: number;
  readonly label: string;
}

export interface CartesianInput {
  readonly width: number;
  readonly height: number;
  readonly dir: Direction;
  readonly timeAxisDirection: TimeAxisDirection;
  readonly xKind: XKind;
  readonly formatters: ChartFormatters;
  readonly formatValue: (value: number) => string;
  readonly series: readonly PlotSeries[];
  readonly markerLines: readonly PlotMarkerLine[];
  readonly yDomain?: readonly [number, number];
  readonly yLabel?: string;
  readonly directLabels: boolean;
}

export interface Tick {
  readonly position: number;
  readonly label: string;
}

export interface PlotPointModel {
  readonly x: number;
  readonly y: number;
  readonly title: string;
}

export interface SeriesModel {
  readonly id: string;
  readonly style: SeriesStyle;
  readonly line: string;
  readonly area: string | null;
  readonly points: readonly PlotPointModel[];
  readonly endLabel: {
    readonly text: string;
    readonly fullText: string;
    readonly x: number;
    readonly y: number;
    readonly anchor: 'start' | 'end';
  } | null;
}

export interface CartesianModel {
  readonly width: number;
  readonly height: number;
  readonly plot: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
  /** The side the y axis sits on: the side where time starts. */
  readonly yAxisSide: 'left' | 'right';
  readonly xTicks: readonly Tick[];
  readonly yTicks: readonly Tick[];
  readonly yLabel: {
    readonly text: string;
    readonly x: number;
    readonly y: number;
    readonly anchor: 'start' | 'end';
  } | null;
  readonly series: readonly SeriesModel[];
  readonly markerLines: readonly (PlotMarkerLine & { readonly position: number })[];
}

const AXIS_ROOM = 52;
const NARROW_AXIS_ROOM = 44;
const LABEL_ROOM = 100;
const EDGE_ROOM = 12;
const TOP_ROOM = 12;
const HEADER_ROW = 18;
const BOTTOM_ROOM = 30;
const NARROW_WIDTH = 480;
const LABEL_GAP = 8;
const LABEL_MIN_SPACING = 14;
const END_LABEL_MAX_CHARS = 14;
const TARGET_TICK_SPACING = 90;
const MAX_MARKERS_PER_SERIES = 30;
const DAY_MS = 86_400_000;

function definedXs(series: readonly PlotSeries[], lines: readonly PlotMarkerLine[]): number[] {
  return [
    ...series.flatMap((s) => s.points.filter((p) => p.y !== null).map((p) => p.x)),
    ...lines.map((m) => m.x),
  ];
}

function definedYs(series: readonly PlotSeries[]): number[] {
  return series.flatMap((s) => s.points.flatMap((p) => (p.y === null ? [] : [p.y])));
}

/** Tick positions and a position function for the x axis. Time uses UTC so a day never shifts. */
function makeXAxis(
  kind: XKind,
  domain: readonly [number, number],
  range: readonly [number, number],
  count: number,
) {
  if (kind === 'time') {
    const scale = scaleUtc()
      .domain([new Date(domain[0]), new Date(domain[1])])
      .range([...range]);
    return {
      position: (value: number) => scale(new Date(value)),
      // The data is per day. A short span makes d3 tick every few hours, which would print one
      // date several times, so only the ticks that start a day are kept.
      ticks: () =>
        scale
          .ticks(count)
          .map((date) => date.getTime())
          .filter((time) => time % DAY_MS === 0),
    };
  }
  const scale = scaleLinear()
    .domain([...domain])
    .range([...range]);
  return { position: (value: number) => scale(value), ticks: () => scale.ticks(count) };
}

function guardRange(min: number, max: number, pad: number): readonly [number, number] {
  return min === max ? [min - pad, max + pad] : [min, max];
}

function buildSeries(
  series: PlotSeries,
  xPos: (value: number) => number,
  yPos: (value: number) => number,
  baseline: number,
  input: CartesianInput,
): Omit<SeriesModel, 'endLabel'> {
  const curve = series.step ? curveStepAfter : curveLinear;
  const toX = (p: PlotPoint): number => xPos(p.x);
  const toY = (p: PlotPoint): number => yPos(p.y ?? Number.NaN);
  const isDefined = (p: PlotPoint): boolean => p.y !== null;
  const line = lineShape<PlotPoint>().defined(isDefined).x(toX).y(toY).curve(curve).digits(2)(
    series.points as PlotPoint[],
  );
  const area = series.fill
    ? areaShape<PlotPoint>().defined(isDefined).x(toX).y0(baseline).y1(toY).curve(curve).digits(2)(
        series.points as PlotPoint[],
      )
    : null;
  const defined = series.points.filter(isDefined);
  const shown =
    series.markers === 'none'
      ? []
      : series.markers === 'last' || defined.length > MAX_MARKERS_PER_SERIES
        ? defined.slice(-1)
        : defined;
  return {
    id: series.id,
    style: series.style,
    line: line ?? '',
    area,
    points: shown.map((p) => ({
      x: toX(p),
      y: toY(p),
      title: `${series.label}: ${input.formatValue(p.y ?? 0)}, ${
        input.xKind === 'time' ? input.formatters.fullDate(p.x) : input.formatters.number(p.x)
      }`,
    })),
  };
}

/** Everything a renderer needs, as plain numbers and path strings. Pure: no DOM, no state. */
export function buildCartesianModel(input: CartesianInput): CartesianModel {
  const { width, height, dir, xKind, formatters, formatValue } = input;
  const populated = input.series.filter((s) => s.points.some((p) => p.y !== null));
  if (populated.length === 0) {
    throw new ChartDataError('CHART_NO_DATA', 'no series has a defined value to draw');
  }
  const narrow = width < NARROW_WIDTH;
  const reversed = dir === 'rtl' && input.timeAxisDirection === 'follow-document';
  const yAxisSide = reversed ? 'right' : 'left';
  const axisRoom = narrow ? NARROW_AXIS_ROOM : AXIS_ROOM;
  const labelRoom = input.directLabels && !narrow ? LABEL_ROOM : EDGE_ROOM;
  const left = yAxisSide === 'left' ? axisRoom : labelRoom;
  const right = yAxisSide === 'left' ? labelRoom : axisRoom;
  const header = (input.yLabel ? HEADER_ROW : 0) + (input.markerLines.length > 0 ? HEADER_ROW : 0);
  const plot = { left, right: width - right, top: TOP_ROOM + header, bottom: height - BOTTOM_ROOM };

  const xs = definedXs(input.series, input.markerLines);
  const [xMin, xMax] = guardRange(Math.min(...xs), Math.max(...xs), xKind === 'time' ? DAY_MS : 1);
  const xAxis = makeXAxis(
    xKind,
    [xMin, xMax],
    reversed ? [plot.right, plot.left] : [plot.left, plot.right],
    Math.max(2, Math.floor((plot.right - plot.left) / TARGET_TICK_SPACING)),
  );

  const ys = definedYs(input.series);
  const [lo, hi] = input.yDomain ?? guardRange(Math.min(0, ...ys), Math.max(...ys), 1);
  const yScale = scaleLinear().domain([lo, hi]).nice().range([plot.bottom, plot.top]);
  const yPos = (value: number): number => yScale(value);
  const baseline = yPos(Math.max(yScale.domain()[0] ?? 0, 0));

  const built = populated.map((s) => ({
    source: s,
    model: buildSeries(s, xAxis.position, yPos, baseline, input),
  }));
  const labelSide = reversed ? 'left' : 'right';
  const labelled = built.filter((b) => b.source.endLabel && b.model.points.length > 0);
  const spread = spreadLabels(
    labelled.map((b) => b.model.points.at(-1)?.y ?? 0),
    LABEL_MIN_SPACING,
    plot.top,
    plot.bottom,
  );
  const labelFor = (id: string, source: PlotSeries) => {
    const index = labelled.findIndex((b) => b.source.id === id);
    const last = labelled[index]?.model.points.at(-1);
    if (!last || !input.directLabels || narrow) return null;
    return {
      text: truncateLabel(source.label, END_LABEL_MAX_CHARS),
      fullText: source.label,
      x: labelSide === 'right' ? last.x + LABEL_GAP : last.x - LABEL_GAP,
      y: spread[index] ?? last.y,
      anchor: anchorExtending(labelSide === 'right' ? 'right' : 'left', dir),
    } as const;
  };

  const axisX = yAxisSide === 'left' ? plot.left - LABEL_GAP : plot.right + LABEL_GAP;
  return {
    width,
    height,
    plot,
    yAxisSide,
    xTicks: xAxis.ticks().map((value) => ({
      position: xAxis.position(value),
      label: xKind === 'time' ? formatters.axisDate(value) : formatters.number(value),
    })),
    yTicks: yScale.ticks(5).map((value) => ({ position: yPos(value), label: formatValue(value) })),
    yLabel: input.yLabel
      ? {
          text: input.yLabel,
          x: axisX,
          y: TOP_ROOM + (input.markerLines.length > 0 ? HEADER_ROW : 0) - 2,
          anchor: anchorExtending(yAxisSide === 'left' ? 'right' : 'left', dir),
        }
      : null,
    series: built.map((b) => ({ ...b.model, endLabel: labelFor(b.source.id, b.source) })),
    markerLines: input.markerLines.map((m) => ({ ...m, position: xAxis.position(m.x) })),
  };
}
