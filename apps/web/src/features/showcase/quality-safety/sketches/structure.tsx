/** Sketches of the structure and the envelope works. */
import { FAULT, GOOD, HEAVY, LINE, SHADE, SOLID, range } from './parts';

export function Rebar({ found }: { readonly found: boolean }) {
  return (
    <>
      <rect x="20" y="20" width="200" height="110" className={SOLID} />
      {range(9).map((i) => {
        // A missing bar leaves a wide gap where the fault is.
        if (found && i === 5) return null;
        return <path key={i} d={`M${String(36 + i * 21)} 26v98`} className={HEAVY} />;
      })}
      {range(5).map((i) => (
        <path key={i} d={`M26 ${String(34 + i * 21)}h188`} className={LINE} />
      ))}
      {found ? (
        <ellipse cx="141" cy="75" rx="26" ry="44" className={FAULT} strokeDasharray="5 4" />
      ) : (
        range(4).map((i) => (
          <circle key={i} cx={57 + i * 42} cy={55 + (i % 2) * 42} r="4" className={GOOD} />
        ))
      )}
    </>
  );
}

export function Concrete({ found }: { readonly found: boolean }) {
  return (
    <>
      <rect x="85" y="14" width="70" height="122" className={SHADE} />
      <path d="M60 136h120" className={HEAVY} />
      {found
        ? [
            [98, 112, 6],
            [112, 122, 8],
            [132, 108, 5],
            [142, 124, 7],
            [104, 98, 4],
          ].map(([x, y, r]) => (
            <circle key={`${String(x)}-${String(y)}`} cx={x} cy={y} r={r} className={SOLID} />
          ))
        : null}
      {found ? (
        <>
          <path d="M118 100v34" className={HEAVY} />
          <rect x="88" y="88" width="64" height="46" className={FAULT} strokeDasharray="5 4" />
        </>
      ) : (
        <rect x="88" y="88" width="64" height="46" className={GOOD} />
      )}
    </>
  );
}

export function Blockwork({ found }: { readonly found: boolean }) {
  return (
    <>
      {range(5).map((row) =>
        range(row % 2 ? 5 : 4).map((column) => {
          const width = 46;
          const x = row % 2 ? Math.max(28, 5 + column * width) : 28 + column * width;
          const end = Math.min(212, row % 2 ? 5 + (column + 1) * width : x + width);
          return (
            <rect
              key={`${String(row)}-${String(column)}`}
              x={x}
              y={38 + row * 20}
              width={end - x}
              height="20"
              className={SOLID}
            />
          );
        }),
      )}
      <rect x="28" y={found ? 30 : 24} width="184" height={found ? 8 : 14} className={SHADE} />
      <path d="M16 138h208" className={HEAVY} />
      {found ? (
        <rect x="20" y="24" width="200" height="18" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <path d="M28 24h184" className={GOOD} />
      )}
    </>
  );
}

export function Membrane({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M30 18v104h190v16H14V18z" className={SHADE} />
      {found ? (
        <>
          <path d="M34 82v36h66M112 114h108" className={HEAVY} strokeWidth="4" />
          <circle cx="106" cy="117" r="17" className={FAULT} strokeDasharray="5 4" />
          <path d="M24 56h24" className={FAULT} strokeDasharray="4 3" />
        </>
      ) : (
        <>
          <path d="M34 52v66h186" className={HEAVY} strokeWidth="4" />
          <path d="M24 52h24" className={GOOD} />
        </>
      )}
    </>
  );
}
