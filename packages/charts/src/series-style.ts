import { ChartDataError } from './errors.js';
import type { MarkerShape, SeriesStyle } from './types.js';

/** The palette has six categorical colours. They are used in order and never cycled. */
export const MAX_SERIES = 6;

const DASHES: readonly (string | null)[] = [null, '7 4', '2 4', '9 3 2 3', '12 5', '1 5'];
const MARKERS: readonly MarkerShape[] = [
  'circle',
  'square',
  'triangle',
  'diamond',
  'cross',
  'plus',
];

/** Series `index` (0 to 5): its colour, dash pattern and marker shape. All three differ. */
export function seriesStyle(index: number, context = 'series'): SeriesStyle {
  const dash = DASHES[index];
  const marker = MARKERS[index];
  if (dash === undefined || marker === undefined) {
    throw new ChartDataError(
      'CHART_TOO_MANY_SERIES',
      `${context} is number ${index + 1}, but a chart has at most ${MAX_SERIES} series`,
    );
  }
  return { colourIndex: index, dash, marker };
}

/** A design-token reference. Written as a CSS variable, never a colour value. */
export function colourVar(colourIndex: number): string {
  return `var(--color-chart-${colourIndex + 1})`;
}

/** Marker outline centred on (cx, cy) with half-size r, as an SVG path. */
export function markerPath(shape: MarkerShape, cx: number, cy: number, r: number): string {
  const f = (n: number): string => String(Math.round(n * 100) / 100);
  switch (shape) {
    case 'circle':
      return `M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0z`;
    case 'square':
      return `M${f(cx - r)} ${f(cy - r)}h${f(2 * r)}v${f(2 * r)}h${f(-2 * r)}z`;
    case 'triangle':
      return `M${f(cx)} ${f(cy - r)}L${f(cx + r)} ${f(cy + r)}H${f(cx - r)}z`;
    case 'diamond':
      return `M${f(cx)} ${f(cy - r)}L${f(cx + r)} ${f(cy)}L${f(cx)} ${f(cy + r)}L${f(cx - r)} ${f(cy)}z`;
    case 'cross':
      return `M${f(cx - r)} ${f(cy - r)}L${f(cx + r)} ${f(cy + r)}M${f(cx + r)} ${f(cy - r)}L${f(cx - r)} ${f(cy + r)}`;
    case 'plus':
      return `M${f(cx - r)} ${f(cy)}H${f(cx + r)}M${f(cx)} ${f(cy - r)}V${f(cy + r)}`;
  }
}

/** Cross and plus are strokes with no inside, so they are drawn without a fill. */
export function isStrokeMarker(shape: MarkerShape): boolean {
  return shape === 'cross' || shape === 'plus';
}
