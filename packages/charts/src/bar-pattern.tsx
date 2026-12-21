import { colourVar } from './series-style.js';

const TILE = 6;
const OVERLAY_STROKE = { stroke: 'var(--color-surface)', strokeWidth: 1.5 } as const;

/**
 * A fill for bar series `index`: the series colour plus a pattern that differs per series, so
 * two bars never differ by colour alone. Index 0 is solid. Must sit inside a `<defs>`.
 */
export function BarPattern({ id, index }: { readonly id: string; readonly index: number }) {
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width={TILE} height={TILE}>
      <rect width={TILE} height={TILE} style={{ fill: colourVar(index) }} />
      {index === 1 && <path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" style={OVERLAY_STROKE} />}
      {index === 2 && <circle cx={3} cy={3} r={1.1} style={{ fill: 'var(--color-surface)' }} />}
      {index === 3 && <path d="M0 3H6" style={OVERLAY_STROKE} />}
      {index === 4 && <path d="M0 3H6M3 0V6" style={OVERLAY_STROKE} />}
      {index === 5 && <path d="M3 0V6" style={OVERLAY_STROKE} />}
    </pattern>
  );
}
