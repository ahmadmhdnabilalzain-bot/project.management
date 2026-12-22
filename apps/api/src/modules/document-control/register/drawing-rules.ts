import { DRAWING_CONTAINERS, type DrawingContainer } from '@pm/contracts';
/** Pure rules of the drawing register: revision codes and the container moves (design 02 §2.3, §3.2). */

export const CONTAINERS = DRAWING_CONTAINERS;
export type Container = DrawingContainer;

export const REVISION_PHASES = ['preliminary', 'contract'] as const;
export type RevisionPhase = (typeof REVISION_PHASES)[number];

const PREFIX: Record<RevisionPhase, string> = { preliminary: 'P', contract: 'C' };

/** The code of the `seq`th revision of a phase: `P01`, `P02`, then `C01`. It is never typed (R-15). */
export function revisionCode(phase: RevisionPhase, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) {
    throw new RangeError(`A revision sequence starts at 1, got ${String(seq)}.`);
  }
  return `${PREFIX[phase]}${String(seq).padStart(2, '0')}`;
}

const MOVES = {
  share: { from: 'wip', to: 'shared' },
  'withdraw-to-wip': { from: 'shared', to: 'wip' },
  publish: { from: 'shared', to: 'published' },
  withdraw: { from: 'published', to: 'archived' },
} as const satisfies Record<string, { from: Container; to: Container }>;

export type RevisionAction = keyof typeof MOVES;

/** The container the action leads to from `current`, or `undefined` when it is not allowed there. */
export function mayMove(action: RevisionAction, current: Container): Container | undefined {
  const move = MOVES[action];
  return move.from === current ? move.to : undefined;
}
