import { colourVar, isStrokeMarker, markerPath } from './series-style.js';
import type { SeriesStyle } from './types.js';
import { BarPattern } from './bar-pattern.js';

export interface LegendEntry {
  readonly id: string;
  readonly label: string;
  readonly style: SeriesStyle;
  /** `line` shows the dash and marker; `bar` shows the fill pattern. */
  readonly kind: 'line' | 'bar';
}

const SWATCH_WIDTH = 28;
const SWATCH_HEIGHT = 14;

function Swatch({ entry, idBase }: { readonly entry: LegendEntry; readonly idBase: string }) {
  const colour = colourVar(entry.style.colourIndex);
  const mid = SWATCH_HEIGHT / 2;
  if (entry.kind === 'bar') {
    const patternId = `${idBase}-swatch-${entry.style.colourIndex}`;
    return (
      <svg aria-hidden="true" width={SWATCH_WIDTH} height={SWATCH_HEIGHT}>
        <defs>
          <BarPattern id={patternId} index={entry.style.colourIndex} />
        </defs>
        <rect
          width={SWATCH_WIDTH}
          height={SWATCH_HEIGHT}
          style={{ fill: `url(#${patternId})`, stroke: colour, strokeWidth: 1 }}
        />
      </svg>
    );
  }
  const stroked = isStrokeMarker(entry.style.marker);
  return (
    <svg aria-hidden="true" width={SWATCH_WIDTH} height={SWATCH_HEIGHT}>
      <line
        x1={1}
        x2={SWATCH_WIDTH - 1}
        y1={mid}
        y2={mid}
        style={{ stroke: colour, strokeWidth: 2.5 }}
        strokeDasharray={entry.style.dash ?? undefined}
      />
      <path
        d={markerPath(entry.style.marker, SWATCH_WIDTH / 2, mid, 4)}
        style={{
          fill: stroked ? 'none' : colour,
          stroke: colour,
          strokeWidth: stroked ? 2 : 0,
        }}
      />
    </svg>
  );
}

/** The legend is HTML, so it wraps on a narrow screen and reads as a list to assistive technology. */
export function Legend({
  entries,
  label,
  idBase,
}: {
  readonly entries: readonly LegendEntry[];
  readonly label: string;
  readonly idBase: string;
}) {
  return (
    <ul
      aria-label={label}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '0.25rem 1rem',
        listStyle: 'none',
        margin: 0,
        marginBlockStart: '0.5rem',
        padding: 0,
        color: 'var(--color-text-muted)',
        fontSize: 'var(--text-sm)',
      }}
    >
      {entries.map((entry) => (
        <li
          key={entry.id}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem' }}
        >
          <Swatch entry={entry} idBase={idBase} />
          <span style={{ unicodeBidi: 'isolate' }}>{entry.label}</span>
        </li>
      ))}
    </ul>
  );
}
