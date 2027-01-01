/**
 * Our own drawn sketches, shown where a site photo would be. `found` shows the fault and `done` the
 * work as it should be. They are diagrams and say so in their label: never a picture of a real site.
 */
import type { ReactNode } from 'react';
import { Pipe, Electrical, Duct, Tiles, Facade, Ceiling, Store } from './sketches/services';
import { Edge, Cables, Housekeeping, Board, Material } from './sketches/site';
import { Rebar, Concrete, Blockwork, Membrane } from './sketches/structure';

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
      {caption !== undefined && (
        <figcaption className="text-sm text-text-muted">{caption}</figcaption>
      )}
    </figure>
  );
}
