import type { CSSProperties } from 'react';

/**
 * Styles are inline and reference design tokens by name (`var(--color-*)`), so the package needs
 * no stylesheet and no Tailwind scan. Only logical properties are used, so Arabic mirrors.
 */
export const visuallyHidden: CSSProperties = {
  position: 'absolute',
  insetInlineStart: 0,
  blockSize: 1,
  inlineSize: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
};

export const svgText: CSSProperties = {
  fill: 'var(--color-chart-axis)',
  fontFamily: 'var(--font-sans)',
  fontSize: 12,
  unicodeBidi: 'isolate',
};

export const svgLabelText: CSSProperties = {
  ...svgText,
  fill: 'var(--color-text)',
  // A surface-coloured halo keeps a label readable where it crosses a line.
  paintOrder: 'stroke',
  stroke: 'var(--color-surface)',
  strokeWidth: 3,
  strokeLinejoin: 'round',
};
