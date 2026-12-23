/** Line sketches of the day's work, drawn for the demo. They picture no real place or person. */
import type { Report } from './data';

const range = (count: number) => Array.from({ length: count }, (_, i) => i);

function Drawing({ kind }: { readonly kind: Report['sketch'] }) {
  switch (kind) {
    case 'slab':
      // Columns, a deck on props and the rebar mat on it.
      return (
        <>
          {range(5).map((i) => (
            <path key={i} d={`M${60 + i * 130} 180V70M${90 + i * 130} 180l20-60 20 60`} />
          ))}
          <path d="M40 70H600M40 86H600M40 180H600" />
          {range(36).map((i) => (
            <path key={i} d={`M${48 + i * 15} 70v-12`} />
          ))}
          <path d="M40 60H600M520 58V14h-120M400 14v22M388 36h24" />
        </>
      );
    case 'facade':
      return (
        <>
          {range(4).map((floor) =>
            range(8).map((bay) => (
              <path
                key={`${floor}-${bay}`}
                d={`M${80 + bay * 55} ${30 + floor * 38}h48v30h-48z${floor * 8 + bay < 21 ? `M${86 + bay * 55} ${54 + floor * 38}l18-18` : ''}`}
                strokeDasharray={floor * 8 + bay < 21 ? undefined : '4 4'}
              />
            )),
          )}
          <path d="M40 182H600M560 182V20l-50 14M520 30v60h-40" />
        </>
      );
    case 'masonry':
      return (
        <>
          {range(7).map((course) =>
            range(10).map((block) => (
              <path
                key={`${course}-${block}`}
                d={`M${70 + block * 48 + (course % 2) * 24} ${180 - (course + 1) * 18}h46v16h-46z`}
                strokeDasharray={course > 4 && block > 3 ? '3 4' : undefined}
              />
            )),
          )}
          <path d="M40 182H600M220 54h120" />
        </>
      );
    case 'services':
      return (
        <>
          <path d="M40 30H600M40 182H600" />
          <path d="M60 60H420v50h180M60 92H388v50h212" />
          <path d="M60 130H260v30h340" strokeDasharray="6 4" />
          {range(6).map((i) => (
            <path key={i} d={`M${90 + i * 60} 30v30M${90 + i * 60} 60v32`} />
          ))}
          <path d="M470 60v-14h60v14M500 46V30" />
        </>
      );
    case 'ceiling':
      return (
        <>
          <path d="M40 24H600M40 182H600" />
          {range(12).map((i) => (
            <path key={i} d={`M${70 + i * 45} 24v60`} />
          ))}
          <path d="M60 84H580M60 94H580" />
          {range(9).map((i) => (
            <path key={i} d={`M${60 + i * 40} 84v10`} />
          ))}
          <path d="M430 94h150" strokeDasharray="5 5" />
          <path d="M300 182l24-70M348 182l-24-70M312 148h24M308 164h32" />
        </>
      );
    case 'sandstorm':
      return (
        <>
          <path d="M40 182H600M470 182V34H180M470 34h60M470 34l-70-20-220 20M230 34v56h24" />
          <path d="M80 182v-70h90v70M180 182v-100h70v100" />
          {range(9).map((i) => (
            <path
              key={i}
              d={`M${40 + (i % 3) * 30} ${50 + i * 14}c80-14 140 14 220 0s150-12 260 2`}
              strokeDasharray="14 10"
              opacity="0.6"
            />
          ))}
        </>
      );
  }
}

export function Sketch({
  kind,
  label,
}: {
  readonly kind: Report['sketch'];
  readonly label: string;
}) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 640 196"
      fill="none"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-full rounded-control border border-card-line bg-surface-2 stroke-grey-700"
    >
      <Drawing kind={kind} />
    </svg>
  );
}
