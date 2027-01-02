import type {
  WorkflowCloseOutcome,
  WorkflowInstanceStatus,
  WorkflowStepOutcome,
  WorkflowSystemWithdrawReason,
  WorkflowStepStatus,
  WorkflowTimerKind,
  WorkflowDecisionOutcome,
} from '@pm/contracts';
import type { BusinessCalendar } from './calendar.js';
import type { Scalar } from './conditions.js';
import type { StepDefinition } from './definition.js';

/** A person who may act on a step: the user and the organisation they act for. */
export interface Candidate {
  readonly userId: string;
  readonly organisationId: string;
}

export interface StepState {
  readonly id: string;
  readonly key: string;
  readonly stageIndex: number;
  readonly cycle: number;
  readonly status: WorkflowStepStatus;
  readonly candidates: readonly Candidate[];
  readonly openedAt: Date | null;
  readonly dueAt: Date | null;
  readonly outcome: WorkflowStepOutcome | null;
  /** The deciding user, or null when the system decided (`deemed_accepted`). */
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  /** Reminders that have fired. */
  readonly remindersFired: number;
  /** 0 until the step is overdue, 1 at the breach, 2 and up for each escalation level after it. */
  readonly breachLevel: number;
  /** When a deemed outcome was due but not granted because the system was late; a person decides. */
  readonly deemedWithheldAt: Date | null;
  readonly rowVersion: number;
  /** When the question that waits for the submitter was put, or null when none waits. */
  readonly awaitingSince: Date | null;
  /** The business time left when the question stopped the clock; null while it runs. */
  readonly remainingBusinessMs: number | null;
  /** The questions of this step and their answers, oldest first. Append-only. */
  readonly clarifications: readonly ClarificationEntry[];
}

export interface ClarificationEntry {
  readonly kind: 'requested' | 'answered';
  /** ISO instant. */
  readonly at: string;
  readonly by: string;
  readonly organisationId: string;
  /** The question's words, or the module's reference to the answer. Never logged or emitted. */
  readonly text: string;
}

export interface DecisionState {
  readonly id: string;
  readonly stepId: string;
  readonly stepKey: string;
  readonly cycle: number;
  readonly actorId: string | null;
  /** Whose step the actor took as their delegate; null when they acted in their own name. */
  readonly actingForId: string | null;
  /** The organisation the actor decided for; null with a null actor. */
  readonly actorOrganisationId: string | null;
  readonly outcome: WorkflowStepOutcome;
  readonly signatureEventId: string | null;
  /** Free text: never in a log, an event or an audit payload. */
  readonly comment: string | null;
  readonly hasText: boolean;
  readonly decidedAt: Date;
}

export interface TimerState {
  readonly id: string;
  readonly stepId: string;
  readonly kind: WorkflowTimerKind;
  /** The reminder's place (0 and up), 0 for the breach and the deemed moment, the escalation level (1 and up). */
  readonly level: number;
  readonly fireAt: Date;
  /** `paused` while a question waits: the tick only ever takes `pending`. */
  readonly status: 'pending' | 'paused' | 'fired' | 'cancelled';
}

/** Whether a step applies to this cycle: decided once from the facts at start, or when its stage becomes next. */
export type PlanEntry = 'applicable' | 'skipped' | 'dynamic';

/** A maker-checker rule a module adds at start. It can only tighten the template (ADR-0014 D2). */
export interface ExtraConstraint {
  readonly stepKey: string;
  readonly actorNot: readonly string[];
}

/** A person who acted in an earlier instance of the record. */
export interface ActorOfStep {
  /** The step they decided, or null for having submitted the instance. */
  readonly stepKey: string | null;
  readonly actorId: string;
}

export interface WorkflowState {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly templateKey: string;
  /** The template version this cycle runs on. A resubmission may move to a newer one (ADR-0014 D3). */
  readonly templateVersion: number;
  readonly cycle: number;
  readonly status: WorkflowInstanceStatus;
  readonly closeOutcome: WorkflowCloseOutcome | null;
  readonly decisiveOutcome: Exclude<
    WorkflowStepOutcome,
    'for_information' | 'revise_and_resubmit' | 'rejected'
  > | null;
  readonly closedBy: 'user' | 'system' | null;
  /** Why the owning module withdrew it as the system; null for every other close. */
  readonly closeReasonCode: WorkflowSystemWithdrawReason | null;
  readonly submitterId: string;
  readonly submitterOrganisationId: string;
  /** Everyone who submitted any cycle of this instance or of the revisions before it. */
  readonly submitterIds: readonly string[];
  /** Who decided which step in the instances before this one (maker-checker). Fixed at the start. */
  readonly priorActors: readonly ActorOfStep[];
  readonly factsPublic: Readonly<Record<string, Scalar>>;
  readonly plan: Readonly<Record<string, PlanEntry>>;
  readonly extraConstraints: readonly ExtraConstraint[];
  /** True when the module passed a contract clause that provides deemed approval. */
  readonly deemedProvision: boolean;
  /** Steps of the current cycle. Earlier cycles stay in the database and are never edited. */
  readonly steps: readonly StepState[];
  /** Every decision of every cycle, oldest first. Append-only. */
  readonly decisions: readonly DecisionState[];
  /** Timers of the current cycle. */
  readonly timers: readonly TimerState[];
  readonly rowVersion: number;
  /** The closed instance of the same record that this one follows, or null (ADR-0014 ER-9). */
  readonly previousInstanceId: string | null;
}

/** Why a deemed outcome was not granted and a person has to decide. */
export type DeemedWithheldReason = 'access_lost' | 'restored' | 'late';

/** What a transition tells the outside world. The service turns these into events, audit entries, hooks and work items. */
export type WorkflowEffect =
  | { readonly type: 'step_opened'; readonly stepId: string }
  /** An open step whose role was resolved again: its people changed, its clocks did not. */
  | {
      readonly type: 'step_reassigned';
      readonly stepId: string;
      /** Those who may act now and could not before: they alone are told. */
      readonly added: readonly string[];
    }
  /** A maker-checker rule now bars someone who holds a work item of this open step. */
  | { readonly type: 'assignees_changed'; readonly stepId: string; readonly userId: string }
  | { readonly type: 'step_unassignable'; readonly stepId: string }
  /** The ball is with the submitter, and comes back with the answer. */
  | { readonly type: 'clarification_requested'; readonly stepId: string }
  | { readonly type: 'clarification_answered'; readonly stepId: string }
  | { readonly type: 'step_skipped'; readonly stepId: string }
  | { readonly type: 'step_cancelled'; readonly stepId: string }
  | { readonly type: 'step_decided'; readonly stepId: string; readonly decisionId: string }
  | { readonly type: 'reminder_due'; readonly stepId: string }
  | { readonly type: 'sla_breached'; readonly stepId: string; readonly level: number }
  | {
      readonly type: 'deemed_withheld';
      readonly stepId: string;
      readonly reason: DeemedWithheldReason;
    }
  | { readonly type: 'returned'; readonly outcome: 'revise_and_resubmit' | 'rejected' }
  | { readonly type: 'closed' };

export interface Transition {
  readonly state: WorkflowState;
  readonly effects: readonly WorkflowEffect[];
}

export interface AssigneeContext {
  readonly recordType: string;
  readonly instanceId: string;
  readonly projectId: string;
  readonly cycle: number;
  readonly factsPublic: Readonly<Record<string, Scalar>>;
}

/** What a signature event must prove before a decision may carry it (ADR-0014 D6, U-14). */
export interface SignatureCheck {
  readonly signatureEventId: string;
  readonly actorId: string;
  /** The company the actor decides for: the signature must be made for the same one. */
  readonly actorOrganisationId: string;
  /** Whom the decision is recorded for: the sealed statement must name the same person. */
  readonly actingForId: string | null;
  readonly instanceId: string;
  readonly stepId: string;
  readonly cycle: number;
  /** What is being decided: a signature for one outcome never carries another. */
  readonly outcome: WorkflowDecisionOutcome;
}

/** What the pure core needs from the outside. Everything here is injected so a test is deterministic. */
export interface EngineDeps {
  readonly now: Date;
  readonly calendar: BusinessCalendar;
  newId(): string;
  /**
   * Proves that a signature event belongs to this actor, this step and this cycle and is unused.
   * Throws `REFERENCE_INVALID` for a missing or hidden event. Absent in a test or a deployment with
   * no signature service: a decision that then carries a signature id is refused (fail closed).
   */
  readonly verifySignature?: (check: SignatureCheck) => Promise<void>;
  /** Who may act on a step. Resolved when the step opens (ADR-0014 D2). */
  resolveCandidates(step: StepDefinition, context: AssigneeContext): Promise<readonly Candidate[]>;
}

/** The module's commercial input at start or resubmit: amounts and its own limits. Used to plan, never stored by the core. */
export interface CommercialInput {
  readonly facts: Readonly<Record<string, Scalar>>;
  readonly thresholds: Readonly<Record<string, Scalar>>;
}

/** Deep-mutable working copy, so a transition edits freely and returns a readonly result. */
export type Mutable<T> = T extends Date
  ? T
  : T extends readonly (infer U)[]
    ? Mutable<U>[]
    : T extends object
      ? { -readonly [K in keyof T]: Mutable<T[K]> }
      : T;

export function draft(state: WorkflowState): Mutable<WorkflowState> {
  return structuredClone(state) as Mutable<WorkflowState>;
}
