import { THEMES, type ThemeName, type TokenMap } from './tokens.js';

/**
 * The WCAG 2.2 AA contrast rules of the theme: 4.5:1 for text, 3:1 for UI parts and the focus
 * ring. The product's own tokens are held to them by apps/web/src/theme/tokens.test.ts, and a
 * client's colours by the loader.
 */
export const channels = (hex: string): number[] =>
  [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);

/** WCAG 2.2 relative luminance of an sRGB colour. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = channels(hex).map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Each status keeps to its own part of the colour wheel, so a hue always means one thing. */
export const STATUS_HUES: Record<string, [number, number]> = {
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

export interface Pair {
  readonly role: string;
  readonly fg: string;
  readonly bg: string;
  readonly need: number;
}

const on = (role: string, fg: string, bgs: string[], need: number): Pair[] =>
  bgs.map((bg) => ({ role, fg, bg, need }));

/** Every text and surface pair the interface uses, by token name. */
export const PAIRS: readonly Pair[] = [
  ...on('brand ink (headings, figures)', 'ink', MENUS, TEXT),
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

/** Hue in degrees, 0 to 360; a pure grey has hue 0. */
function hue(hex: string): number {
  const [r = 0, g = 0, b = 0] = channels(hex);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const raw = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (raw * 60 + 360) % 360;
}

/** One sentence per status colour outside its hue: a green "critical" would mislead. */
export function hueFailures(themes: Readonly<Record<ThemeName, TokenMap>>): string[] {
  return THEMES.flatMap((theme) =>
    Object.entries(STATUS_HUES).flatMap(([status, [low, high]]) => {
      const hex = themes[theme][status];
      if (hex === undefined) return [`${theme}: --color-${status} is missing`];
      const found = hue(hex);
      return found < low || found > high
        ? [
            `${theme}: ${status} ${hex} has hue ${found.toFixed(0)}; ` +
              `it must stay between ${String(low)} and ${String(high)}, so it keeps its meaning`,
          ]
        : [];
    }),
  );
}

/** One sentence per pair below its required ratio, naming the pair and the measured ratio. */
export function contrastFailures(themes: Readonly<Record<ThemeName, TokenMap>>): string[] {
  return THEMES.flatMap((theme) =>
    PAIRS.flatMap(({ role, fg, bg, need }) => {
      const [fore, back] = [themes[theme][fg], themes[theme][bg]];
      if (fore === undefined || back === undefined) {
        return [`${theme}: ${role}: --color-${fore === undefined ? fg : bg} is missing`];
      }
      const ratio = contrast(fore, back);
      return ratio < need
        ? [`${theme}: ${role}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${String(need)}:1`]
        : [];
    }),
  );
}
