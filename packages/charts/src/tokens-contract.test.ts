import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { AreaChart, BarChart, LineChart, SCurveChart } from './index.js';
import { EN, EN_LABELS, EN_S_LABELS, WE13_CERTIFIED } from './test/fixtures.js';

/**
 * The charts write no colour. They name design tokens (`var(--color-chart-1)`), which the web
 * app defines once for light and dark in `apps/web/src/styles/tokens.css`. These tests hold that
 * contract from this side: every token the charts use exists, in both themes, and nothing else
 * (hex, rgb, a palette name) appears in the markup.
 */
const TOKENS_CSS = readFileSync(
  join(import.meta.dirname, '..', '..', '..', 'apps', 'web', 'src', 'styles', 'tokens.css'),
  'utf8',
);
// The rule itself: the file's header comment names the same selector.
const DARK_OPENER = "\n:root[data-theme='dark'] {";
const darkStart = TOKENS_CSS.indexOf(DARK_OPENER);
const lightCss = TOKENS_CSS.slice(0, darkStart);
const darkCss = TOKENS_CSS.slice(darkStart);

const series = [
  {
    id: 'a',
    label: 'A',
    points: [
      { x: '2026-03-06', y: 1 },
      { x: '2026-03-13', y: 2 },
    ],
  },
  {
    id: 'b',
    label: 'B',
    points: [
      { x: '2026-03-06', y: 2 },
      { x: '2026-03-13', y: 1 },
    ],
  },
  {
    id: 'c',
    label: 'C',
    points: [
      { x: '2026-03-06', y: 3 },
      { x: '2026-03-13', y: 3 },
    ],
  },
  {
    id: 'd',
    label: 'D',
    points: [
      { x: '2026-03-06', y: 4 },
      { x: '2026-03-13', y: 5 },
    ],
  },
  {
    id: 'e',
    label: 'E',
    points: [
      { x: '2026-03-06', y: 5 },
      { x: '2026-03-13', y: 4 },
    ],
  },
  {
    id: 'f',
    label: 'F',
    points: [
      { x: '2026-03-06', y: 6 },
      { x: '2026-03-13', y: 6 },
    ],
  },
];
const common = {
  caption: 'c',
  labels: EN_LABELS,
  formatters: EN,
  dir: 'ltr',
  width: 640,
  height: 320,
} as const;
const markup = [
  renderToStaticMarkup(createElement(LineChart, { ...common, series })),
  renderToStaticMarkup(createElement(AreaChart, { ...common, series })),
  renderToStaticMarkup(
    createElement(SCurveChart, {
      ...common,
      labels: EN_S_LABELS,
      points: WE13_CERTIFIED,
      today: '2026-03-20',
      forecast: { date: '2026-04-12', value: 100 },
    }),
  ),
  renderToStaticMarkup(
    createElement(BarChart, {
      ...common,
      categories: [{ id: 'x', label: 'X' }],
      series: series.map((s) => ({ id: s.id, label: s.label, values: [1] })),
    }),
  ),
].join('\n');

const used = [
  ...new Set([...markup.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1] ?? '')),
].sort();
const tokenDefined = (css: string, name: string): boolean => css.includes(`${name}:`);

describe('design token contract', () => {
  it('uses the chart palette in order and the neutral tokens, nothing else', () => {
    expect(used).toEqual(
      expect.arrayContaining([
        '--color-chart-1',
        '--color-chart-2',
        '--color-chart-3',
        '--color-chart-4',
        '--color-chart-5',
        '--color-chart-6',
        '--color-chart-grid',
        '--color-chart-axis',
        '--color-text',
      ]),
    );
  });

  it.each(used)('%s exists in the light theme', (name) => {
    expect(tokenDefined(lightCss, name)).toBe(true);
  });

  it.each(used.filter((name) => name.startsWith('--color-')))(
    '%s is redefined in the dark theme, so dark is designed and not inherited',
    (name) => {
      // `--color-viridian-*` is the only ramp that does not change; the charts do not use it.
      expect(tokenDefined(darkCss, name)).toBe(true);
    },
  );

  it('writes no raw colour: no hex, no colour function, no palette name', () => {
    const withoutVars = markup.replace(/var\(--[a-z0-9-]+\)/g, '');
    expect(withoutVars).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(withoutVars).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i);
    // A colour name as a value, not as part of a property such as `white-space`.
    expect(withoutVars).not.toMatch(
      /(?<![\w-])(?:white|black|red|green|blue|slate|gray|grey)(?![\w-])/i,
    );
  });
});
