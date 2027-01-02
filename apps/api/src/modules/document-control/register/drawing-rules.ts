import { DRAWING_CONTAINERS, type DrawingContainer, type DrawingType } from '@pm/contracts';
/** Pure rules of the drawing register: revision codes and the container moves (design 02 §2.3, §3.2). */

export const CONTAINERS = DRAWING_CONTAINERS;
export type Container = DrawingContainer;

export const REVISION_PHASES = ['preliminary', 'contract'] as const;
export type RevisionPhase = (typeof REVISION_PHASES)[number];

const PREFIX: Record<RevisionPhase, string> = { preliminary: 'P', contract: 'C' };

/** The `number`th code of a phase: `P01`, `P02`, then `C01`. It is never typed (R-15). */
export function revisionCode(phase: RevisionPhase, number: number): string {
  if (!Number.isInteger(number) || number < 1) {
    throw new RangeError(`A revision number starts at 1, got ${String(number)}.`);
  }
  return `${PREFIX[phase]}${String(number).padStart(2, '0')}`;
}

/** The number counts inside its phase; `codes` are all the codes of the drawing so far. */
export function nextRevisionCode(phase: RevisionPhase, codes: readonly string[]): string {
  const inPhase = codes.filter((code) => code.startsWith(PREFIX[phase]));
  return revisionCode(phase, inPhase.length + 1);
}

const DESIGN_TYPES: readonly DrawingType[] = ['concept', 'schematic', 'detailed_design'];

/** Design turns into a contract drawing; shop and as-built drawings are what their approval says. */
export const mayIssueForConstruction = (drawing: {
  readonly drawingType: DrawingType;
  readonly revisionPhase: RevisionPhase;
}): boolean =>
  drawing.revisionPhase === 'preliminary' && DESIGN_TYPES.includes(drawing.drawingType);

/** The suitability codes the register acts on (design 02 §2.4). */
export const ISSUED_FOR_TENDER = 'IFT';
const ISSUED_FOR_CONSTRUCTION = 'IFC';

/**
 * A tender is let on the design, before there is anything to build from: never on a shop or as-built
 * drawing, and not once the current published revision is issued for construction.
 */
export const mayIssueForTender = (drawing: {
  readonly drawingType: DrawingType;
  readonly currentIsContract: boolean;
  /** The code of the current published revision; null when there is none or it has none. */
  readonly currentStatusCode: string | null;
}): boolean =>
  !needsApproval(drawing.drawingType) &&
  !drawing.currentIsContract &&
  drawing.currentStatusCode !== ISSUED_FOR_CONSTRUCTION;

/**
 * A drawing that is for construction before any contract revision (C) of it is published: what it
 * holds is not to be built from, and every place that shows or prints it says so.
 */
export const isContractRevisionPending = (drawing: {
  readonly drawingType: DrawingType;
  readonly currentPublishedRevisionId: string | null;
  readonly currentIsContract: boolean;
  readonly constructionIssuedAt: Date | null;
}): boolean =>
  drawing.drawingType === 'ifc' &&
  !drawing.currentIsContract &&
  (drawing.currentPublishedRevisionId !== null || drawing.constructionIssuedAt !== null);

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

/**
 * A shop or as-built drawing is the contractor's answer to a design and is published only once it was
 * approved. Every other type is design, which only a consultant issues (design 02 §3.2).
 */
export const needsApproval = (type: DrawingType): boolean =>
  type === 'shop_drawing' || type === 'as_built';

/** A file that was turned away or removed is not a candidate for anything. */
const DISCARDED = new Set(['infected', 'rejected', 'deleted']);

export type RevisionFile =
  | { readonly state: 'ready'; readonly id: string; readonly sha256: string }
  | { readonly state: 'missing' }
  | { readonly state: 'not-ready' };

/**
 * The file a revision goes out with: the newest upload that was not discarded, and only if it
 * passed the scan. A newer upload still on its way holds the move back, so that a replacement is
 * never overtaken by the file it replaces.
 */
export function revisionFile(
  newestFirst: readonly { id: string; status: string; sha256: string | null }[],
): RevisionFile {
  const newest = newestFirst.find((file) => !DISCARDED.has(file.status));
  if (newest === undefined) return { state: 'missing' };
  return newest.status === 'clean' && newest.sha256 !== null
    ? { state: 'ready', id: newest.id, sha256: newest.sha256 }
    : { state: 'not-ready' };
}
