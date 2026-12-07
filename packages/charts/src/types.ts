/** Document direction, supplied by the host (`i18n.dir()`); charts never read the DOM. */
export type Direction = 'ltr' | 'rtl';

/**
 * `follow-document` runs a time series right to left in Arabic. `ltr` keeps time left to right
 * in every language. The default needs an Arabic reviewer (design dashboards §5.3, Q-8).
 */
export type TimeAxisDirection = 'follow-document' | 'ltr';

/** `time` takes calendar dates (`YYYY-MM-DD`); `linear` takes numbers. */
export type XKind = 'time' | 'linear';
export type XValue = string | number;

/** `y: null` is "no value" and leaves a gap. It is never drawn as zero. */
export interface Point {
  readonly x: XValue;
  readonly y: number | null;
}

export interface SeriesInput {
  /** Stable, unique within a chart. Used for keys and the table column. */
  readonly id: string;
  /** Shown in the legend, on the line and in the table. Already translated. */
  readonly label: string;
  readonly points: readonly Point[];
}

export type MarkerShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'cross' | 'plus';

/** How one series looks. Colour is only one of three carriers: the dash and the marker also differ. */
export interface SeriesStyle {
  /** 0 to 5, the token `--color-chart-<n + 1>`. */
  readonly colourIndex: number;
  /** SVG dash array, or null for a solid line. */
  readonly dash: string | null;
  readonly marker: MarkerShape;
}

/** Strings the host translates. Charts hold no copy of their own (Standards §10). */
export interface ChartLabels {
  readonly showTable: string;
  readonly hideTable: string;
  /** Accessible name of the legend list. */
  readonly legend: string;
  /** Header of the first table column (the date or the category). */
  readonly xAxis: string;
  /** Table cell for a missing value, for example "No value". Never "0". */
  readonly noValue: string;
}

/** Formatting is injected so the digit choice (Western or Arabic-Indic) stays the host's setting. */
export interface ChartFormatters {
  number(value: number, options?: Intl.NumberFormatOptions): string;
  /** Short calendar date for an axis tick, for example "6 Mar". Input is a UTC midnight. */
  axisDate(epochMs: number): string;
  /** Full calendar date for the table and the summary, for example "6 Mar 2026". */
  fullDate(epochMs: number): string;
}

/** Sizing. Omit `width` and the chart fills its container (responsive); set it for a fixed render. */
export interface ChartSizing {
  readonly width?: number;
  readonly height?: number;
  /** Width over height while responsive. Reserved up front, so a late chart causes no layout shift. */
  readonly aspectRatio?: number;
}
