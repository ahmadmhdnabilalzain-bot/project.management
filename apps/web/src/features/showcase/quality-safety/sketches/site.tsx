/** Sketches of the site's safety and stores. */
import { FAULT, GOOD, HEAVY, LINE, SHADE, SOLID, range } from './parts';

export function Edge({ found }: { readonly found: boolean }) {
  return (
    <>
      <path d="M14 108h130v22H14z" className={SHADE} />
      <path
        d={
          found
            ? 'M36 108V60M80 108V60M36 70h44'
            : 'M36 108V60M88 108V60M140 108V60M36 66h104M36 86h104'
        }
        className={HEAVY}
      />
      {found ? (
        <rect x="86" y="54" width="62" height="54" className={FAULT} strokeDasharray="5 4" />
      ) : (
        <path d="M14 102h130" className={GOOD} />
      )}
    </>
  );
}

export function Cables({ found }: { readonly found: boolean }) {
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

export function Housekeeping({ found }: { readonly found: boolean }) {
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

export function Board({ found }: { readonly found: boolean }) {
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

export function Material({ found }: { readonly found: boolean }) {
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
