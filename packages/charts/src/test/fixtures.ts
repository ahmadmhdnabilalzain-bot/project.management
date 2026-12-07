import { createChartFormatters } from '../format.js';
import type { SCurveLabels, SCurvePoint } from '../s-curve-chart.js';
import type { ChartFormatters, ChartLabels } from '../types.js';

export const EN_LABELS: ChartLabels = {
  showTable: 'Show data table',
  hideTable: 'Hide data table',
  legend: 'Legend',
  xAxis: 'Week ending',
  noValue: 'No value',
};

export const AR_LABELS: ChartLabels = {
  showTable: 'عرض جدول البيانات',
  hideTable: 'إخفاء جدول البيانات',
  legend: 'مفتاح الرسم',
  xAxis: 'نهاية الأسبوع',
  noValue: 'لا توجد قيمة',
};

export const EN_S_LABELS: SCurveLabels = {
  ...EN_LABELS,
  planned: 'Planned',
  actual: 'Actual',
  certified: 'Certified',
  forecast: 'Forecast',
  today: 'Today',
};

export const AR_S_LABELS: SCurveLabels = {
  ...AR_LABELS,
  planned: 'المخطط',
  actual: 'الفعلي',
  certified: 'المعتمد',
  forecast: 'التوقع',
  today: 'اليوم',
};

export const EN = createChartFormatters({ locale: 'en-AE-u-nu-latn' });
export const AR = createChartFormatters({ locale: 'ar-AE-u-nu-latn' });
export const AR_INDIC = createChartFormatters({ locale: 'ar-AE-u-nu-arab' });

/** Worked example WE-13 of the live progress report design: weekly baseline, three weeks claimed. */
export const WE13: readonly SCurvePoint[] = [
  { date: '2026-03-06', planned: 15, actual: 12 },
  { date: '2026-03-13', planned: 30, actual: 27 },
  { date: '2026-03-20', planned: 65, actual: 48 },
  { date: '2026-03-27', planned: 100, actual: null },
];

export const WE13_CERTIFIED: readonly SCurvePoint[] = WE13.map((p, i) => ({
  ...p,
  certified: [10, 25, null, null][i] ?? null,
}));

export const EN_CAPTION =
  'Progress is 17 points behind plan at 20 Mar 2026, forecast to finish on 12 Apr 2026.';
export const AR_CAPTION = 'التقدم متأخر عن الخطة بمقدار 17 نقطة في 20 مارس 2026.';

/**
 * Locale-independent formatters for golden markup. Intl output (month names, digit shapes) changes
 * with the ICU data of the Node version, so a snapshot that used it would fail on a runtime bump.
 * Intl behaviour itself is asserted in the component tests with `toMatch`, not in snapshots.
 */
export const STUB: ChartFormatters = {
  number: (value, options) =>
    options?.style === 'percent' ? `${String(Math.round(value * 10000) / 100)}%` : String(value),
  axisDate: (epochMs) => new Date(epochMs).toISOString().slice(5, 10),
  fullDate: (epochMs) => new Date(epochMs).toISOString().slice(0, 10),
};
