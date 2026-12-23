import type { PartyClass, SubmittalKind } from '@pm/contracts';
import { INTERNAL_STEP_KEYS } from './review-chain.js';

/**
 * Who reads a submittal without having a step of it (ledger L-083): the developer's side and every
 * consultant office of the project, from the moment the submittal reaches the consultant's side.
 * Reading only. What a step said is still told by `mayReadResult` (RULINGS §26).
 */
export const READER_CLASSES = ['developer', 'consultant'] as const satisfies readonly PartyClass[];

export const isReaderClass = (partyClass: string): boolean =>
  (READER_CLASSES as readonly string[]).includes(partyClass);

/** The contractor's own check is inside the contractor; any other step has reached outside. */
export const reachesReaders = (stepKey: string): boolean => !INTERNAL_STEP_KEYS.has(stepKey);

/**
 * A priced submittal is not shared: money is read through its contract alone. A new kind does not
 * compile until it says which it is, and a kind this code has never heard of is not shared.
 */
const SHARED: Readonly<Record<SubmittalKind, boolean>> = { mas: true, shop_drawing: true };

export const isSharedKind = (kind: string): boolean =>
  Object.hasOwn(SHARED, kind) && SHARED[kind as SubmittalKind];

export const SHARED_KINDS = (Object.keys(SHARED) as SubmittalKind[]).filter((kind) => SHARED[kind]);
