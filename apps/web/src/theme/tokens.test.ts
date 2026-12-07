import { describe, expect, it } from 'vitest';
import { readBlocks, readThemes, readTokensCss, THEMES, type ThemeName } from './read-tokens';

/**
 * The colour tokens (src/styles/tokens.css) held to the MubinFlow system they were ported from
 * (docs/design/brand-and-theme.md): an ink-and-paper base, ONE accent family, four status colours
 * that each keep to their own hue, a chart palette that stays apart for colour-blind readers, and
 * WCAG 2.2 AA contrast (4.5:1 text, 3:1 UI parts and the focus ring) for every pair, in both themes.
 */
const themes = readThemes();

const of = (theme: ThemeName, name: string): string => {
  const value = themes[theme][name];
  if (value === undefined) throw new Error(`${theme}: no --color-${name}`);
  return value;
};

// --- colour maths ----------------------------------------------------------------------------

const channels = (hex: string): number[] =>
  [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);

/** WCAG 2.2 relative luminance of an sRGB colour. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = channels(hex).map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function hsl(hex: string): { h: number; s: number; l: number } {
  const [r = 0, g = 0, b = 0] = channels(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const raw = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (raw * 60 + 360) % 360, s, l };
}

/** Largest minus smallest channel, 0 to 255: how far a colour is from a pure grey. */
const spread = (hex: string): number => {
  const values = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return Math.max(...values) - Math.min(...values);
};

// Colour-blindness simulation (Machado, Oliveira and Fernandes 2009, full severity) and OKLab.
type Matrix = readonly (readonly [number, number, number])[];
const CVD: Record<'protan' | 'deutan', Matrix> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};

const linear = (hex: string): number[] =>
  channels(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));

function seen(hex: string, kind: 'sight' | 'protan' | 'deutan'): number[] {
  const v = linear(hex);
  if (kind === 'sight') return v;
  return CVD[kind].map(([a, b, c]) =>
    Math.min(1, Math.max(0, a * (v[0] ?? 0) + b * (v[1] ?? 0) + c * (v[2] ?? 0))),
  );
}

function oklab([r = 0, g = 0, b = 0]: number[]): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Euclidean distance in OKLab, times 100, as a given kind of sight sees the two colours. */
function distance(a: string, b: string, kind: 'sight' | 'protan' | 'deutan' = 'sight'): number {
  const x = oklab(seen(a, kind));
  const y = oklab(seen(b, kind));
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

// --- the token groups ------------------------------------------------------------------------

/** The one accent family: a deep green with a little blue in it (hue 150 to 180). */
const ACCENT = [
  'accent',
  'accent-hover',
  'accent-press',
  'accent-text',
  'accent-soft',
  'accent-tint',
  'accent-line',
  'focus',
  'chart-1',
];
const RAMP = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((n) => `viridian-${String(n)}`);
/** Greys stay grey: almost no hue. */
const GREYS = [
  'grey-100',
  'grey-200',
  'grey-300',
  'grey-500',
  'grey-700',
  'text',
  'text-muted',
  'text-faint',
  'border',
  'divider',
  'divider-strong',
  'canvas',
  'surface',
  'surface-2',
  'raised',
  'ink',
];
/** Each status keeps to its own part of the colour wheel, so a hue always means one thing. */
const STATUS_HUES: Record<string, [number, number]> = {
  positive: [100, 150],
  attention: [28, 50],
  critical: [0, 12],
  info: [205, 220],
};
const STATUS = Object.keys(STATUS_HUES);
const SURFACES = ['canvas', 'surface', 'surface-2'];
const MENUS = [...SURFACES, 'raised'];
const TEXT = 4.5;
const UI = 3;

interface Pair {
  readonly role: string;
  readonly fg: string;
  readonly bg: string;
  readonly need: number;
}

const on = (role: string, fg: string, bgs: string[], need: number): Pair[] =>
  bgs.map((bg) => ({ role, fg, bg, need }));

/** Every text and surface pair the interface uses, by token name. */
const PAIRS: Pair[] = [
  ...on('body text', 'text', [...MENUS, 'grey-100', 'grey-200', 'accent-soft'], TEXT),
  ...on(
    'muted text (descriptions, meta)',
    'text-muted',
    [...MENUS, 'accent-soft', 'grey-200'],
    TEXT,
  ),
  ...on('quiet text, placeholder', 'text-faint', SURFACES, TEXT),
  ...on('grey 700 text', 'grey-700', [...SURFACES, 'grey-100'], TEXT),
  ...on('label on an accent fill', 'on-accent', ['accent', 'accent-hover', 'accent-press'], TEXT),
  ...on(
    'accent as text (link, selected)',
    'accent-text',
    [...MENUS, 'accent-soft', 'accent-tint'],
    TEXT,
  ),
  ...on('body text on the accent tint', 'text', ['accent-tint'], TEXT),
  ...STATUS.flatMap((status) => [
    ...on(`${status} word`, status, [...MENUS, `${status}-tint`], TEXT),
    ...on(`body text on the ${status} tint`, 'text', [`${status}-tint`], TEXT),
    ...on(`muted text on the ${status} tint`, 'text-muted', [`${status}-tint`], TEXT),
  ]),
  ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [
    ...on(`avatar ${String(n)} initials`, `avatar-ink-${String(n)}`, [`avatar-${String(n)}`], TEXT),
    ...on(`body text on avatar ${String(n)}`, 'text', [`avatar-${String(n)}`], TEXT),
  ]),
  ...on('disabled control label', 'disabled-text', ['disabled-bg'], UI),
  ...on('control border (input, secondary button)', 'border', MENUS, UI),
  ...on('focus ring', 'focus', MENUS, UI),
  ...on('accent fill against the page (button, selected)', 'accent', SURFACES, UI),
  ...[1, 2, 3, 4, 5, 6].flatMap((n) =>
    on(`chart colour ${String(n)}`, `chart-${String(n)}`, ['surface', 'canvas'], UI),
  ),
  ...on('chart axis words', 'chart-axis', ['surface', 'canvas'], TEXT),
];

describe('tokens.css: contrast (WCAG 2.2 AA)', () => {
  it.each(THEMES)('every text and surface pair passes in the %s theme', (theme) => {
    const failing = PAIRS.map((pair) => ({
      ...pair,
      ratio: contrast(of(theme, pair.fg), of(theme, pair.bg)),
    }))
      .filter((pair) => pair.ratio < pair.need)
      .map(
        (pair) =>
          `${pair.role}: ${pair.fg} on ${pair.bg} is ${pair.ratio.toFixed(2)}:1, needs ${String(pair.need)}`,
      );
    expect(failing).toEqual([]);
  });

  it('checks a meaningful number of pairs', () => {
    // A guard against the list above being emptied by accident.
    expect(PAIRS.length).toBeGreaterThanOrEqual(100);
  });
});

describe('tokens.css: the system', () => {
  it('keeps the ink and paper base', () => {
    expect(of('light', 'canvas')).toBe('#f4f6f8');
    expect(of('light', 'ink')).toBe('#10151c');
    expect(of('dark', 'ink')).toBe('#f4f6f8');
    expect(of('dark', 'canvas')).toBe('#0e1217');
  });

  it('has one accent family, a deep blue-green, in both themes', () => {
    const off = THEMES.flatMap((theme) =>
      [...ACCENT, ...RAMP]
        .filter((name) => {
          const { h } = hsl(of(theme, name));
          return h < 150 || h > 180;
        })
        .map((name) => `${theme}: ${name} ${of(theme, name)}`),
    );
    expect(off).toEqual([]);
  });

  it('the accent fill is deep in light and light in dark', () => {
    expect(hsl(of('light', 'accent')).l).toBeLessThan(0.3);
    expect(hsl(of('dark', 'accent')).l).toBeGreaterThan(0.5);
  });

  it('the viridian ramp runs light to dark without a break', () => {
    const lightness = RAMP.map((name) => hsl(of('light', name)).l);
    expect(lightness.every((l, i) => i === 0 || l < (lightness[i - 1] ?? 1))).toBe(true);
  });

  it('greys carry almost no hue', () => {
    const off = THEMES.flatMap((theme) =>
      GREYS.filter((name) => spread(of(theme, name)) > 28).map(
        (name) => `${theme}: ${name} ${of(theme, name)}`,
      ),
    );
    expect(off).toEqual([]);
  });

  it('each status colour stays in its own hue band', () => {
    const off = THEMES.flatMap((theme) =>
      Object.entries(STATUS_HUES)
        .filter(([name, [lo, hi]]) => {
          const { h } = hsl(of(theme, name));
          return h < lo || h > hi;
        })
        .map(([name]) => `${theme}: ${name} ${of(theme, name)}`),
    );
    expect(off).toEqual([]);
  });

  it('has no purple, violet or magenta anywhere (hue 262 to 345)', () => {
    const off = THEMES.flatMap((theme) =>
      Object.entries(themes[theme])
        .filter(([, hex]) => {
          const { h, s } = hsl(hex);
          return s > 0.12 && h > 262 && h < 345;
        })
        .map(([name, hex]) => `${theme}: ${name} ${hex}`),
    );
    expect(off).toEqual([]);
  });

  it('dark writes every colour light writes (no token falls back to its light value)', () => {
    const blocks = readBlocks();
    const colours = (block: Record<string, string>): string[] =>
      Object.keys(block).filter((name) => name.startsWith('--color-'));
    // The ramp is the same in both themes: it is the palette the themes pick their steps from.
    const missing = colours(blocks.light).filter(
      (name) =>
        name !== '--color-*' && !name.startsWith('--color-viridian-') && !(name in blocks.dark),
    );
    expect(missing).toEqual([]);
  });

  it('dark lifts with a hairline, not a black shadow', () => {
    const { dark } = readBlocks();
    expect(dark['--shadow-elev-1']).toMatch(/^0 0 0 1px var\(--color-/);
    expect(dark['--shadow-elev-2']).toMatch(/^0 0 0 1px var\(--color-/);
  });

  it('resets the default palette, so a raw palette class cannot compile', () => {
    expect(readBlocks().light['--color-*']).toBe('initial');
    expect(readTokensCss()).toContain('--color-*: initial;');
  });
});

describe('tokens.css: the chart palette', () => {
  const NEED = { adjacentCvd: 8, adjacentSight: 15, anyCvd: 4, anySight: 9, seqStep: 0.05 };
  const cvd = (a: string, b: string): number =>
    Math.min(distance(a, b, 'protan'), distance(a, b, 'deutan'));

  it.each(THEMES)(
    'the six categorical colours stay apart for every kind of sight (%s)',
    (theme) => {
      const colours = [1, 2, 3, 4, 5, 6].map((n) => of(theme, `chart-${String(n)}`));
      const fails = colours.flatMap((a, i) =>
        colours.slice(i + 1).flatMap((b, offset) => {
          const adjacent = offset === 0;
          const pair = `chart-${String(i + 1)} and chart-${String(i + offset + 2)}`;
          return [
            ...(cvd(a, b) < (adjacent ? NEED.adjacentCvd : NEED.anyCvd)
              ? [`${pair}: colour-blind distance`]
              : []),
            ...(distance(a, b) < (adjacent ? NEED.adjacentSight : NEED.anySight)
              ? [`${pair}: distance`]
              : []),
          ];
        }),
      );
      expect(fails).toEqual([]);
    },
  );

  it.each(THEMES)(
    'the sequential ramp moves one way, and its far end reads on a card (%s)',
    (theme) => {
      const seq = [1, 2, 3, 4, 5].map((n) => of(theme, `chart-seq-${String(n)}`));
      const lightness = seq.map((hex) => oklab(linear(hex))[0]);
      const steps = lightness.slice(1).map((l, i) => l - (lightness[i] ?? 0));
      const oneWay =
        steps.every((d) => d <= -NEED.seqStep) || steps.every((d) => d >= NEED.seqStep);
      expect(oneWay).toBe(true);
      // The end furthest from the card surface (the darkest step in light, the lightest in dark).
      const far = seq[seq.length - 1] ?? '';
      expect(contrast(far, of(theme, 'surface'))).toBeGreaterThanOrEqual(UI);
    },
  );
});
