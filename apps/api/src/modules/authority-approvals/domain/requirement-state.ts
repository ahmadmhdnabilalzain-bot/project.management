/**
 * The computed state of a requirement (authority design §2.5). The only code that derives it: the
 * register, the gates and the screens all read this answer and never recompute it. Pure: the day to
 * judge by is passed in.
 */
import type { ChainOutcome } from './inspection.js';

export const REQUIREMENT_STATES = [
  'withdrawn',
  'not_applicable',
  'unanswered',
  'waived',
  'reapproval_needed',
  'missing',
  'in_progress',
  'awaiting_acceptance',
  'failed',
  'open_actions',
  'expired',
  'met',
] as const;
export type RequirementState = (typeof REQUIREMENT_STATES)[number];

/** The current document of a requirement, if any. */
export interface DocumentFacts {
  /** The last day it is valid, `YYYY-MM-DD`; `null` when it does not expire. */
  readonly expiresOn: string | null;
  readonly accepted: boolean;
  /** The file passed its scan. Until then nothing is proven by it. */
  readonly ready: boolean;
}

export interface RequirementFacts {
  readonly decision: 'open' | 'waived' | 'withdrawn';
  readonly applicability: 'applies' | 'not_applicable' | 'unanswered';
  readonly needsAcceptance: boolean;
  /** A change invalidated an approval that was obtained (AA-3, no writer yet). */
  readonly reapprovalOpen: boolean;
  readonly document: DocumentFacts | null;
  /** What the visits filed against the item prove; `null` or absent when there are none. */
  readonly inspection?: ChainOutcome | null;
}

/** An authority's judgement of a visit outranks any file filed against the same item. */
export function computeState(facts: RequirementFacts, asOf: string): RequirementState {
  if (facts.decision === 'withdrawn') return 'withdrawn';
  if (facts.applicability === 'not_applicable') return 'not_applicable';
  if (facts.applicability === 'unanswered') return 'unanswered';
  if (facts.decision === 'waived') return 'waived';
  if (facts.reapprovalOpen) return 'reapproval_needed';
  const { document, inspection = null } = facts;
  if (inspection === 'failed' || inspection === 'open_actions') return inspection;
  if (inspection === 'unaccepted' && facts.needsAcceptance) return 'awaiting_acceptance';
  if (inspection === 'passed' || inspection === 'unaccepted') return 'met';
  if (document === null) return inspection === 'pending' ? 'in_progress' : 'missing';
  // ISO days compare as text. The expiry day itself is still valid.
  if (document.expiresOn !== null && document.expiresOn < asOf) return 'expired';
  if (!document.ready) return 'in_progress';
  if (facts.needsAcceptance && !document.accepted) return 'awaiting_acceptance';
  return 'met';
}

const MET: ReadonlySet<RequirementState> = new Set([
  'met',
  'waived',
  'not_applicable',
  'withdrawn',
]);

export const countsAsMet = (state: RequirementState): boolean => MET.has(state);
