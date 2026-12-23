/**
 * Our own drawn sketches, shown where a site photo would be. `found` shows the fault and `done` the
 * work as it should be. They are diagrams and say so in their label: never a picture of a real site.
 */
import type { ReactNode } from 'react';

export type SketchKind =
  | 'rebar'
  | 'concrete'
  | 'honeycomb'
  | 'blockwork'
  | 'membrane'
  | 'pipe'
  | 'electrical'
  | 'duct'
  | 'tiles'
  | 'facade'
  | 'ceiling'
  | 'store'
  | 'edge'
  | 'cables'
  | 'housekeeping'
  | 'board'
  | 'material';

export type SketchState = 'found' | 'done';

const range = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

const LINE = 'fill-none stroke-text-muted';
const HEAVY = 'fill-none stroke-text';
const SOLID = 'fill-surface stroke-text-muted';
const SHADE = 'fill-divider stroke-text-muted';
const FAULT = 'fill-none stroke-critical';
const GOOD = 'fill-none stroke-positive';

function Rebar({ found }: { readonly found: boolean }) {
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

function Concrete({ found }: { readonly found: boolean }) {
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
          ].map(([x, y, r]) => <circle key={`${String(x)}-${String(y)}`} cx={x} cy={y} r={r} className={SOLID} />)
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

function Blockwork({ found }: { readonly found: boolean }) {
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

function Membrane({ found }: { readonly found: boolean }) {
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

function Pipe({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M16 74h96M128 74h96M16 94h96M128 94h96M112 94v40M128 94v40" className={HEAVY} />
      <rect x="106" y="68" width="28" height="32" className={SHADE} />
      <circle cx="54" cy="36" r="20" className={SOLID} />
      <path d="M54 56v18" className={LINE} />
      <path d={found ? 'M54 36l-13 8' : 'M54 36l10-12'} className={found ? FAULT : GOOD} strokeWidth="2.5" />
      {found ? (
        <>
          <path d="M134 104c4 7 4 11 0 11s-4-4 0-11M148 116c4 7 4 11 0 11s-4-4 0-11" className={FAULT} />
          <circle cx="132" cy="102" r="24" className={FAULT} strokeDasharray="5 4" />
        </>
      ) : (
        <path d="m146 108 7 7 14-15" className={GOOD} strokeWidth="3" />
      )}
    </>
  );
}

function Electrical({ found }: { readonly found: boolean }) {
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

function Duct({ found }: { readonly found: boolean }) {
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

function Tiles({ found }: { readonly found: boolean }) {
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

function Facade({ found }: { readonly found: boolean }) {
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

function Ceiling({ found }: { readonly found: boolean }) {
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

function Store({ found }: { readonly found: boolean }) {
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
        <rect key={`${String(x)}-${String(y)}`} x={x} y={y - 16} width="60" height="22" rx="6" className={SOLID} />
      ))}
      {found ? (
        <path d="M40 128h160" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <path d="m196 76 7 7 14-15" className={GOOD} strokeWidth="3" />
      )}
    </>
  );
}

function Edge({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M14 108h130v22H14z" className={SHADE} />
      <path d={found ? 'M36 108V60M80 108V60M36 70h44' : 'M36 108V60M88 108V60M140 108V60M36 66h104M36 86h104'} className={HEAVY} />
      {found ? (
        <rect x="86" y="54" width="62" height="54" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <path d="M14 102h130" className={GOOD} />
      )}
    </>
  );
}

function Cables({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M14 128h212" className={HEAVY} />
      {found ? (
        <>
          <path d="M20 40c40 90 70 90 100 84s50 8 96-30" className={HEAVY} />
          <ellipse cx="120" cy="120" rx="54" ry="16" className={FAULT} strokeDasharray="5 4" />
        </>
      ) : (
        <>
          <path d="M20 40q30 18 50 0t50 0 50 0 50 0" className={HEAVY} />
          {[20, 70, 120, 170, 220].map((x) => (
            <path key={x} d={`M${String(x)} 26v14`} className={LINE} />
          ))}
          <path d="M40 118h160" className={GOOD} />
        </>
      )}
    </>
  );
}

function Housekeeping({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M14 128h212" className={HEAVY} />
      <path d="M22 20v108M218 20v108" className={LINE} />
      {found ? (
        <>
          <path d="m60 126 70-22M80 110l60 16M112 126l52-18" className={HEAVY} />
          <rect x="52" y="96" width="120" height="36" className={FAULT} strokeDasharray="5 4" />
        </>
      ) : (
        <>
          <path d="M156 128l-8-34h62l-8 34z" className={SOLID} />
          <path d="M40 112h90m-12-8 12 8-12 8" className={GOOD} />
        </>
      )}
    </>
  );
}

function Board({ found }: { readonly found: boolean }) {
  return (
    <>
      <rect x="84" y="26" width="72" height="92" className={SOLID} />
      {range(4).map((i) => (
        <path key={i} d={`M96 ${String(46 + i * 16)}h48`} className={LINE} />
      ))}
      <path d="M96 118v20M144 118v20" className={LINE} />
      {found ? (
        <path d="M156 26l40 14v92l-40-14z" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <>
          <rect x="130" y="66" width="18" height="15" rx="2" className={SHADE} />
          <path d="M133 66v-5a6 6 0 0 1 12 0v5" className={GOOD} />
        </>
      )}
    </>
  );
}

function Material({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M40 118h160M52 118v12M120 118v12M188 118v12" className={HEAVY} />
      {range(3).map((i) => (
        <rect key={i} x={48 + i * 50} y="70" width="46" height="48" className={SOLID} />
      ))}
      {range(2).map((i) => (
        <rect key={i} x={73 + i * 50} y="24" width="46" height="46" className={SOLID} />
      ))}
      {found ? (
        <>
          <path d="m152 70 10 18-8 10 12 20" className={FAULT} strokeWidth="2.5" />
          <circle cx="170" cy="94" r="30" className={FAULT} strokeDasharray="5 4" />
        </>
      ) : (
        <path d="m200 54 7 7 14-15" className={GOOD} strokeWidth="3" />
      )}
    </>
  );
}

const DRAWINGS: Readonly<Record<SketchKind, (props: { readonly found: boolean }) => ReactNode>> = {
  rebar: Rebar,
  concrete: Concrete,
  honeycomb: Concrete,
  blockwork: Blockwork,
  membrane: Membrane,
  pipe: Pipe,
  electrical: Electrical,
  duct: Duct,
  tiles: Tiles,
  facade: Facade,
  ceiling: Ceiling,
  store: Store,
  edge: Edge,
  cables: Cables,
  housekeeping: Housekeeping,
  board: Board,
  material: Material,
};

/** The sketch that stands for a trade of the checklists. */
export function sketchOfTrade(trade: string): SketchKind {
  const byTrade: Readonly<Record<string, SketchKind>> = {
    plumbing: 'pipe',
    waterproofing: 'membrane',
    tiling: 'tiles',
    plaster: 'blockwork',
    joinery: 'material',
  };
  return byTrade[trade] ?? (trade in DRAWINGS ? (trade as SketchKind) : 'material');
}

export const isSketchKind = (value: string): value is SketchKind => value in DRAWINGS;

export function Sketch({
  kind,
  state,
  label,
  caption,
}: {
  readonly kind: SketchKind;
  readonly state: SketchState;
  /** What the drawing shows, for a reader who does not see it. */
  readonly label: string;
  readonly caption?: string;
}) {
  const Drawing = DRAWINGS[kind];
  return (
    <figure className="m-0 flex flex-col gap-1.5">
      <svg
        role="img"
        aria-label={label}
        viewBox="0 0 240 150"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="w-full rounded-card border border-card-line bg-surface-2"
      >
        <Drawing found={state === 'found'} />
      </svg>
      {caption !== undefined && <figcaption className="text-sm text-text-muted">{caption}</figcaption>}
    </figure>
  );
}
