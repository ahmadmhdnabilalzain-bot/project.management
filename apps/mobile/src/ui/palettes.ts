/**
 * The tokens of the web (`apps/web/src/styles/tokens.css`), by the same names. A test holds the two
 * together. Hairlines, ink, and one yellow that means "now, or waits for you".
 */
export const palettes = {
  light: {
    canvas: '#f4f6f8',
    raised: '#ffffff',
    divider: '#e3e7ed',
    border: '#7c818a',
    text: '#10151c',
    textMuted: '#434c59',
    textFaint: '#5b6471',
    accent: '#10151c',
    onAccent: '#f4f6f8',
    now: '#f7c948',
    nowSoft: '#fdf3d4',
    nowText: '#7a5c0c',
    critical: '#b42318',
    criticalTint: '#fceceb',
    positive: '#226b2f',
  },
  dark: {
    canvas: '#10151c',
    raised: '#232b36',
    divider: '#232a35',
    border: '#7a818b',
    text: '#f4f6f8',
    textMuted: '#aeb7c4',
    textFaint: '#8c96a5',
    accent: '#f4f6f8',
    onAccent: '#10151c',
    now: '#f7c948',
    nowSoft: '#2a2517',
    nowText: '#f7c948',
    critical: '#ff8a7a',
    criticalTint: '#2e1816',
    positive: '#7fcf8a',
  },
} as const;

export type Palette = Record<keyof (typeof palettes)['light'], string>;
