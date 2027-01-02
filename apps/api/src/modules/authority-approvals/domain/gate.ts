/** Sums the requirements of one stage gate into its answer (authority design §2.5). Pure. */
import { countsAsMet, type RequirementState } from './requirement-state.js';

export interface GateRequirement {
  readonly requirementKey: string;
  readonly state: RequirementState;
  /** Shown with its state and never counted. */
  readonly informational: boolean;
  readonly assigned: boolean;
  /** The rule of the item cites a source that a person verified. */
  readonly verified: boolean;
}

export interface GateCounts {
  readonly missing: number;
  readonly expired: number;
  readonly openActions: number;
  readonly unanswered: number;
  readonly unassigned: number;
  readonly waived: number;
}

export interface GateSummary {
  readonly state: 'open' | 'blocked';
  /** `none`: no requirement belongs to the gate, which says nothing about what the law asks. */
  readonly coverage: 'verified' | 'partial' | 'none';
  readonly counts: GateCounts;
}

function coverageOf(items: readonly GateRequirement[]): GateSummary['coverage'] {
  if (items.length === 0) return 'none';
  return items.every((item) => item.verified) ? 'verified' : 'partial';
}

export function evaluateGate(items: readonly GateRequirement[]): GateSummary {
  const counted = items.filter((item) => !item.informational);
  const unmet = counted.filter((item) => !countsAsMet(item.state));
  const inState = (state: RequirementState) =>
    counted.filter((item) => item.state === state).length;
  const expired = inState('expired');
  const openActions = inState('open_actions');
  const unanswered = inState('unanswered');
  return {
    state: unmet.length === 0 ? 'open' : 'blocked',
    coverage: coverageOf(items),
    counts: {
      missing: unmet.length - expired - openActions - unanswered,
      expired,
      openActions,
      unanswered,
      unassigned: unmet.filter((item) => !item.assigned).length,
      waived: inState('waived'),
    },
  };
}
