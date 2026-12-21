# @pm/charts

Accessible SVG charts as pure React components: line, area, S-curve (planned against actual,
with a today line and a forecast) and horizontal bar. No state beyond the table toggle, no data
fetching, no DOM reads. Design: `docs/design/dashboards-and-reports.md` §5. Plan row: M09-2.

## Why plain SVG with d3-scale and d3-shape

The design (§5.2) measured the options: d3-scale plus d3-shape plus our own SVG is 21.9 KB gzip
for the primitives, against 139 KB for Recharts and 189 KB for ECharts. The built package,
bundled and minified with React external, is **27.8 KB gzip** (`pnpm --filter @pm/charts build`,
then esbuild). In `apps/web` it is a separate lazy chunk of **24.6 KB gzip**, under the 60 KB
route budget, and the 200 KB initial budget does not change. Because the components are pure,
the same code renders to static HTML (`renderToStaticMarkup`) for the ADR-0017 report PDFs.

## Use

```tsx
import { SCurveChart, createChartFormatters } from '@pm/charts';

const formatters = createChartFormatters({ locale: 'ar-AE-u-nu-latn' }); // the web Formatters.locale

<SCurveChart
  caption="Progress is 17 points behind plan at 20 Mar 2026."
  labels={labels}          // every string, already translated
  formatters={formatters}  // digits (Western or Arabic-Indic) follow the user's setting
  dir="rtl"                // the document direction, from i18n.dir()
  points={[{ date: '2026-03-20', planned: 65, actual: 48 } /* ... */]}
  today="2026-03-20"
  forecast={{ date: '2026-04-12', value: 100 }}
/>;
```

In the web app load charts lazily through `apps/web/src/components/widgets` (`LazySCurveChart`
inside `ChartSuspense`), so no chart lands in the initial bundle.

| Component | Input |
| --- | --- |
| `LineChart`, `AreaChart` | `series`: up to six `{ id, label, points: [{ x, y }] }`. `x` is a `YYYY-MM-DD` date (`xKind: 'time'`, default) or a number (`'linear'`). `y: null` is a gap. |
| `SCurveChart` | `points` of `{ date, planned, actual, certified? }` in percent 0 to 100, `today`, optional `forecast`. |
| `BarChart` | `categories` and up to six `series` of `values` aligned to the categories. |

Sizing: omit `width` and the chart fills its container and keeps its aspect ratio from the first
paint (no layout shift). Set `width` for a fixed render, for example in a report.

## What every chart guarantees

- **A `figure` with a caption.** The caption is one sentence saying what the chart shows. The SVG
  is `role="img"` named by that caption, and its marks are `aria-hidden`.
- **A data table.** The same numbers, as a real table with row and column headers. It is always
  in the DOM, so a screen reader reads it. The button shows it to everyone else
  (`aria-expanded`, `aria-controls`). A missing value reads as the `noValue` label, never as zero.
- **Colour is never the only carrier.** Each series has its own colour, dash pattern and marker
  (bars get a fill pattern). Lines are also named at their end and in the legend.
- **Tokens only.** Colours are `var(--color-chart-1)` to `6`, `--color-chart-grid`, `--color-chart-axis`
  and a few neutrals, so light and dark both work. `tokens-contract.test.ts` checks that every
  token the charts use exists in both themes in `apps/web/src/styles/tokens.css`, and that the
  markup holds no raw colour. At most six series; a seventh throws rather than reusing a colour.
- **Right to left.** The y axis sits where time starts, and in Arabic time runs right to left.
  Pass `timeAxisDirection="ltr"` to keep time left to right (Q-8 in the design, needs an Arabic
  reviewer). Bars grow from the inline-start side. Every SVG text has `direction` and
  `unicode-bidi: isolate`.
- **Reduced motion.** Charts have no animation or transition, so there is nothing to switch off.
  A test fails if one is ever added.

## When something looks wrong

- **A chart does not render and the page shows an error.** Bad input throws `ChartDataError`
  with a stable `code` (`CHART_INVALID_DATE`, `CHART_INVALID_VALUE`, `CHART_X_KIND_MISMATCH`,
  `CHART_TOO_MANY_SERIES`, `CHART_NO_DATA`, `CHART_DUPLICATE_ID`). The message names the series
  and point, never a value. Parse data with the contracts schemas before it reaches a chart; show
  the thrown error in the widget's error state.
- **Colours are missing.** The page lacks `tokens.css`. The charts only name tokens.
- **Text looks the wrong size on first paint.** The chart measures its container after mount.
  Set `width` for server or print renders.
- **Reproduce a geometry bug in a test.** `buildCartesianModel` and `buildBarModel` are pure and
  return plain numbers and path strings; see `cartesian-model.test.ts`.

## Develop

```sh
pnpm --filter @pm/charts lint
pnpm --filter @pm/charts typecheck
pnpm --filter @pm/charts test      # unit, component, axe, golden markup (en, ar)
pnpm --filter @pm/charts build     # dist/, which apps/web imports
```

Golden snapshots are in `src/__snapshots__`. Update them with `vitest -u` only after looking at the
diff.
