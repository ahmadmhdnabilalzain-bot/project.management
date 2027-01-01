/** Drawn sketches of what an inspector looks at. Ours, and labelled as drawings. */
import type { Inspection } from './model';

type Name = Inspection['sketches'][number];

const DRAWINGS: Record<Name, React.ReactNode> = {
  // Bars in two directions, one spacing marked wider than the rest.
  rebar: (
    <>
      {[30, 65, 100, 135, 185].map((x) => (
        <path key={x} d={`M${String(x)} 20V140`} />
      ))}
      {[40, 70, 100, 130].map((y) => (
        <path key={y} d={`M15 ${String(y)}H205`} />
      ))}
      <path d="M135 152H185M135 146v12M185 146v12" strokeDasharray="4 3" />
    </>
  ),
  // A slab section with a bar too close to the soffit.
  cover: (
    <>
      <path d="M15 45H205V115H15Z" />
      <circle cx="50" cy="90" r="5" />
      <circle cx="95" cy="90" r="5" />
      <circle cx="140" cy="107" r="5" />
      <circle cx="185" cy="90" r="5" />
      <path d="M140 115v25M128 140h24" strokeDasharray="4 3" />
    </>
  ),
  // A duct with a damper and no opening beside it.
  damper: (
    <>
      <path d="M15 55H205M15 105H205M90 55v50M130 55v50M95 100l30-40" />
      <path d="M145 62h38v36h-38z" strokeDasharray="5 4" />
    </>
  ),
  // Pipes through a slab with a gap round one of them.
  firestop: (
    <>
      <path d="M15 70H70M100 70h40M170 70h35M15 95H70M100 95h40M170 95h35" />
      <path d="M78 20v120M92 20v120M148 20v120M162 20v120" />
      <path d="M70 70v25M100 70v25" strokeDasharray="4 3" />
    </>
  ),
  // A row of piles with anchors into the ground.
  shoring: (
    <>
      {[30, 55, 80].map((x) => (
        <path key={x} d={`M${String(x)} 20V140`} strokeWidth="6" />
      ))}
      <path d="M80 50l90 40M80 95l90 40M80 20H205M15 140H80" />
    </>
  ),
  // A pipe falling to a manhole.
  drain: (
    <>
      <path d="M15 60L150 95M15 78L150 113M150 45h45v85h-45z" />
      <path d="M20 40l60 16M80 56l-12-10M80 56l-15 2" />
    </>
  ),
};

export function Sketch({ name, caption }: { readonly name: Name; readonly caption: string }) {
  return (
    <figure className="flex flex-col gap-1">
      <svg
        role="img"
        aria-label={caption}
        viewBox="0 0 220 160"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="w-full rounded-control border border-card-line text-text-muted"
      >
        {DRAWINGS[name]}
      </svg>
      <figcaption className="text-sm">{caption}</figcaption>
    </figure>
  );
}
