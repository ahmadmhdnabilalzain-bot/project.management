/**
 * What the investigation and the actions of an incident need (design `04-hse-incidents.md` §3.7
 * and §4.2). Pure: dates come in as civil dates of Dubai, and nothing here reads a clock.
 */
import type {
  ActionStatus,
  ActionType,
  CauseKind,
  CloseBlocker,
  IncidentClass,
  InvestigationLevel,
} from '@pm/contracts';

/** Classes investigated in full, where the person who investigated neither accepts nor closes. */
export const SERIOUS_CLASSES: readonly IncidentClass[] = [
  'lost_time',
  'fatality',
  'dangerous_occurrence',
];

/** Days to investigate, by level (spec 04 §5.6). */
export const INVESTIGATION_DAYS: Record<InvestigationLevel, number> = { full: 7, basic: 30 };

/** Who had a hand in an investigation: none of them accepts or closes a serious one. */
export interface Authorship {
  readonly investigatorUserId: string;
  readonly submittedBy: string | null;
  readonly contributorIds: readonly string[];
}

export function isOwnWork(investigation: Authorship, userId: string): boolean {
  const { investigatorUserId, submittedBy, contributorIds } = investigation;
  return [investigatorUserId, submittedBy, ...contributorIds].includes(userId);
}

/** The cause kinds still missing. A near miss needs any one cause. */
export function missingCauses(
  level: InvestigationLevel,
  incidentClass: string,
  kinds: readonly CauseKind[],
): CauseKind[] {
  if (incidentClass === 'near_miss' && level === 'basic') return kinds.length > 0 ? [] : ['root'];
  const needed: CauseKind[] = level === 'full' ? ['root', 'contributing'] : ['root'];
  return needed.filter((kind) => !kinds.includes(kind));
}

export interface ActionState {
  readonly type: ActionType;
  readonly status: ActionStatus;
  readonly effectivenessResult: string | null;
}

export interface CloseFacts {
  readonly pendingNotices: number;
  readonly workStopped: boolean;
  readonly workResumed: boolean;
  readonly investigationAccepted: boolean;
  /** Causes the level now required still lacks: a class can grow after acceptance. */
  readonly missingCauses: number;
  readonly level: InvestigationLevel;
  readonly actions: readonly ActionState[];
}

/** The first thing that still keeps the incident open, in the order of the design. */
export function closeBlocker(facts: CloseFacts): CloseBlocker | null {
  if (facts.pendingNotices > 0) return 'notices';
  if (facts.workStopped && !facts.workResumed) return 'work_not_resumed';
  if (!facts.investigationAccepted || facts.missingCauses > 0) return 'investigation';
  const tracked = facts.actions.filter((one) => one.type !== 'immediate');
  if (tracked.some((one) => one.status !== 'verified')) return 'actions';
  const unproven = (one: ActionState, index: number) =>
    // Something that did not work needs another action after it.
    (one.effectivenessResult === 'not_effective' && index === tracked.length - 1) ||
    (facts.level === 'full' && one.type === 'preventive' && one.effectivenessResult === null);
  return tracked.some(unproven) ? 'effectiveness' : null;
}
