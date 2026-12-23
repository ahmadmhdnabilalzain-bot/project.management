/** Sketches of the services and the finishes. */
import { FAULT, GOOD, HEAVY, LINE, SHADE, SOLID, range } from './parts';

export function Pipe({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M16 74h96M128 74h96M16 94h96M128 94h96M112 94v40M128 94v40" className={HEAVY} />
      <rect x="106" y="68" width="28" height="32" className={SHADE} />
      <circle cx="54" cy="36" r="20" className={SOLID} />
      <path d="M54 56v18" className={LINE} />
      <path
        d={found ? 'M54 36l-13 8' : 'M54 36l10-12'}
        className={found ? FAULT : GOOD}
        strokeWidth="2.5"
      />
      {found ? (
        <>
          <path
            d="M134 104c4 7 4 11 0 11s-4-4 0-11M148 116c4 7 4 11 0 11s-4-4 0-11"
            className={FAULT}
          />
          <circle cx="132" cy="102" r="24" className={FAULT} strokeDasharray="5 4" />
        </>
      ) : (
        <path d="m146 108 7 7 14-15" className={GOOD} strokeWidth="3" />
      )}
    </>
  );
}

export function Electrical({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M14 34h212M14 46h212" className={LINE} />
      <path d="M70 46v44M80 46v44M160 46v44M170 46v44" className={HEAVY} />
      <rect x="55" y="90" width="40" height="34" className={SOLID} />
      <rect x="145" y={found ? 106 : 90} width="40" height="34" className={SOLID} />
      {found ? (
        <>
          <path d="M160 90v16M170 90v16" className={HEAVY} />
          <path d="M45 90h150" className={FAULT} strokeDasharray="5 4" />
        </>
      ) : (
        <path d="M45 90h150" className={GOOD} strokeDasharray="5 4" />
      )}
    </>
  );
}

export function Duct({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M14 20h212" className={HEAVY} />
      <path d="M50 20v28M190 20v28" className={LINE} />
      <rect x="20" y="48" width="200" height="42" className={SOLID} />
      <rect x="106" y="42" width="24" height="54" className={SHADE} />
      <rect x="20" y={found ? 100 : 118} width="200" height="10" className={SHADE} />
      {found ? (
        <circle cx="118" cy="82" r="30" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <path d="M118 96v18m-6-6 6 6 6-6" className={GOOD} />
      )}
    </>
  );
}

export function Tiles({ found }: { readonly found: boolean }) {
  return (
    <>
      {range(4).map((row) =>
        range(6).map((column) => (
          <rect
            key={`${String(row)}-${String(column)}`}
            x={24 + column * 32}
            y={18 + row * 29}
            width="30"
            height="27"
            className={found && column > 2 && row > 0 ? SHADE : SOLID}
          />
        )),
      )}
      {found ? (
        <rect x="118" y="45" width="100" height="89" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <path d="m190 122 6 6 12-13" className={GOOD} strokeWidth="3" />
      )}
    </>
  );
}

export function Facade({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M14 92h110v30H14z" className={SHADE} />
      <rect x="168" y="12" width="12" height="126" className={SOLID} />
      <path d="M92 84h52v8M144 66v40h24" className={HEAVY} />
      <circle cx="108" cy="84" r="5" className={SOLID} />
      {found ? (
        <rect x="124" y="92" width="44" height="30" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <>
          <rect x="124" y="106" width="44" height="16" className={SHADE} />
          <path d="M124 106h44" className={GOOD} />
        </>
      )}
    </>
  );
}

export function Ceiling({ found }: { readonly found: boolean }) {
  const hangers = found ? [40, 90, 210] : [40, 83, 126, 169, 210];
  return (
    <>
      <path d="M14 22h212" className={HEAVY} />
      <rect x="60" y="40" width="120" height="24" className={SOLID} />
      {hangers.map((x) => (
        <path key={x} d={`M${String(x)} 22v82`} className={LINE} />
      ))}
      <path d="M22 104h196M22 112h196" className={HEAVY} />
      {found ? (
        <rect x="96" y="78" width="108" height="42" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <path d="M40 130h170" className={GOOD} strokeDasharray="6 4" />
      )}
    </>
  );
}

export function Store({ found }: { readonly found: boolean }) {
  const base = found ? 124 : 112;
  return (
    <>
      <path d="M14 132h212" className={HEAVY} />
      {found ? null : <path d="M50 118h140M62 118v14M120 118v14M178 118v14" className={HEAVY} />}
      {[
        [58, base - 6],
        [122, base - 6],
        [90, base - 30],
      ].map(([x = 0, y = 0]) => (
        <rect
          key={`${String(x)}-${String(y)}`}
          x={x}
          y={y - 16}
          width="60"
          height="22"
          rx="6"
          className={SOLID}
        />
      ))}
      {found ? (
        <path d="M40 128h160" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <path d="m196 76 7 7 14-15" className={GOOD} strokeWidth="3" />
      )}
    </>
  );
}
