import type { PartyType, SubmittalKind } from '@pm/contracts';
import { INTERNAL_STEP_KEYS } from './review-chain.js';

/**
 * Who reads a submittal without having a step of it (ledger L-083): the client's side, the lead
 * consultant and the supervision consultant read every one, from the moment it reaches the
 * consultant's side. Reading only. What a step said is still told by `mayReadResult` (RULINGS §26).
 */
export const READS_EVERY_SUBMITTAL = [
  'developer',
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'supervision_consultant',
] as const satisfies readonly PartyType[];

/**
 * A design office may be the contractor's own, and the product does not record who appointed it. It
 * reads the trades it answers for (responsibility matrix), and what it holds a step of.
 */
export const READS_ITS_TRADES = [
  'mep_consultant',
  'design_subconsultant',
] as const satisfies readonly PartyType[];

/** The contractor's own check is inside the contractor; any other step has reached outside. */
export const reachesReaders = (stepKey: string): boolean => !INTERNAL_STEP_KEYS.has(stepKey);

/**
 * A priced submittal is not shared: money is read through its contract alone. A new kind does not
 * compile until it says which it is, and a kind this code has never heard of is not shared.
 */
const SHARED: Readonly<Record<SubmittalKind, boolean>> = {
  mas: true,
  shop_drawing: true,
  method_statement: true,
  rams: true,
  drawing: true,
  specification: true,
  material_sample: true,
  // The client decides it, and the consultants check who may work on site.
  party_approval: true,
};

export const isSharedKind = (kind: string): boolean =>
  Object.hasOwn(SHARED, kind) && SHARED[kind as SubmittalKind];

export const SHARED_KINDS = (Object.keys(SHARED) as SubmittalKind[]).filter((kind) => SHARED[kind]);
