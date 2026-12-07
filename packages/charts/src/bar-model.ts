import { scaleBand, scaleLinear } from 'd3-scale';
import { ChartDataError } from './errors.js';
import { anchorExtending, truncateLabel } from './text-layout.js';
import type { Direction } from './types.js';
import type { Tick } from './cartesian-model.js';

export interface BarCategory {
  readonly id: string;
  readonly label: string;
}

export interface BarSeriesInput {
  readonly id: string;
  readonly label: string;
  /** One value per category, in category order. `null` is "no value": no bar and no label. */
  readonly values: readonly (number | null)[];
}

export interface BarInput {
  readonly width: number;
  readonly height: number;
  readonly dir: Direction;
  readonly categories: readonly BarCategory[];
  readonly series: readonly BarSeriesInput[];
  readonly formatValue: (value: number) => string;
}

export interface BarModel {
  readonly plot: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
  readonly zeroX: number;
  readonly valueTicks: readonly Tick[];
  readonly rows: readonly {
    readonly id: string;
    readonly label: string;
    readonly fullLabel: string;
    readonly labelX: number;
    readonly labelY: number;
    readonly labelAnchor: 'start' | 'end';
    readonly bars: readonly {
      readonly seriesId: string;
      readonly seriesIndex: number;
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly valueLabel: {
        readonly text: string;
        readonly x: number;
        readonly anchor: 'start' | 'end';
      };
    }[];
  }[];
}

const GAP = 8;
const LABEL_SHARE = 0.32;
const MAX_LABEL_ROOM = 180;
const VALUE_ROOM = 64;
const TOP_ROOM = 8;
const BOTTOM_ROOM = 28;
const AVG_CHAR_WIDTH = 7;
const MIN_BAR = 1;
/** Height of one category row for a given number of series, so the host can size the figure. */
export const ROW_HEIGHT_PER_SERIES = 22;
export const ROW_PADDING = 12;

export function barChartHeight(categoryCount: number, seriesCount: number): number {
  return (
    TOP_ROOM + BOTTOM_ROOM + categoryCount * (seriesCount * ROW_HEIGHT_PER_SERIES + ROW_PADDING)
  );
}

export function buildBarModel(input: BarInput): BarModel {
  const { width, height, dir, categories, series, formatValue } = input;
  if (categories.length === 0 || series.every((s) => s.values.every((v) => v === null))) {
    throw new ChartDataError(
      'CHART_NO_DATA',
      'a bar chart needs at least one category with a value',
    );
  }
  for (const s of series) {
    if (s.values.length !== categories.length) {
      throw new ChartDataError(
        'CHART_INVALID_VALUE',
        `series "${s.id}" has ${s.values.length} values for ${categories.length} categories`,
      );
    }
  }
  const labelRoom = Math.min(MAX_LABEL_ROOM, Math.round(width * LABEL_SHARE));
  const rtl = dir === 'rtl';
  const plot = {
    left: rtl ? VALUE_ROOM : labelRoom,
    right: rtl ? width - labelRoom : width - VALUE_ROOM,
    top: TOP_ROOM,
    bottom: height - BOTTOM_ROOM,
  };
  const values = series.flatMap((s) => s.values.flatMap((v) => (v === null ? [] : [v])));
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const xScale = scaleLinear()
    .domain([min, max === min ? min + 1 : max])
    .nice()
    .range(rtl ? [plot.right, plot.left] : [plot.left, plot.right]);
  const rowBand = scaleBand()
    .domain(categories.map((c) => c.id))
    .range([plot.top, plot.bottom])
    .paddingInner(0.3)
    .paddingOuter(0.15);
  const seriesBand = scaleBand()
    .domain(series.map((s) => s.id))
    .range([0, rowBand.bandwidth()])
    .paddingInner(0.1);
  const zeroX = xScale(0);
  const labelChars = Math.floor((labelRoom - GAP) / AVG_CHAR_WIDTH);
  const labelEdge = rtl ? plot.right + GAP : plot.left - GAP;

  return {
    plot,
    zeroX,
    valueTicks: xScale
      .ticks(4)
      .map((value) => ({ position: xScale(value), label: formatValue(value) })),
    rows: categories.map((category, c) => {
      const top = rowBand(category.id) ?? plot.top;
      return {
        id: category.id,
        label: truncateLabel(category.label, labelChars),
        fullLabel: category.label,
        labelX: labelEdge,
        labelY: top + rowBand.bandwidth() / 2,
        labelAnchor: anchorExtending(rtl ? 'right' : 'left', dir),
        bars: series.flatMap((s, seriesIndex) => {
          const value = s.values[c];
          if (value === null || value === undefined) return [];
          const end = xScale(value);
          const x = Math.min(zeroX, end);
          const grows = value >= 0 !== rtl; // which physical side the bar's far end is on
          return [
            {
              seriesId: s.id,
              seriesIndex,
              x,
              y: top + (seriesBand(s.id) ?? 0),
              width: Math.max(MIN_BAR, Math.abs(end - zeroX)),
              height: seriesBand.bandwidth(),
              valueLabel: {
                text: formatValue(value),
                x: grows ? Math.max(zeroX, end) + GAP : Math.min(zeroX, end) - GAP,
                anchor: anchorExtending(grows ? 'right' : 'left', dir),
              },
            },
          ];
        }),
      };
    }),
  };
}
