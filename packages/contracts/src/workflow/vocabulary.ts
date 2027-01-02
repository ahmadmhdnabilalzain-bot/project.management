/**
 * Vocabulary of the approval and workflow engine (ADR-0014). Shared by the engine, its
 * event contracts and, in slice 2, its HTTP routes, so one list defines each value set.
 */

/** What an assignee can record on a step (spec 01 §5.1). `deemed_accepted` is never in this list: only the timer tick records it (ADR-0014 D5). */
export const WORKFLOW_DECISION_OUTCOMES = [
  'approved',
  'approved_with_comments',
  'revise_and_resubmit',
  'rejected',
  'for_information',
] as const;
export type WorkflowDecisionOutcome = (typeof WORKFLOW_DECISION_OUTCOMES)[number];

/** The outcome the engine records on a step, which adds the system-only `deemed_accepted`. */
export const WORKFLOW_STEP_OUTCOMES = [...WORKFLOW_DECISION_OUTCOMES, 'deemed_accepted'] as const;
export type WorkflowStepOutcome = (typeof WORKFLOW_STEP_OUTCOMES)[number];

/** Outcomes that end a cycle and move the instance to `awaiting_resubmission` (spec 01: Rejected is not terminal). */
export const WORKFLOW_CYCLE_ENDING_OUTCOMES = ['revise_and_resubmit', 'rejected'] as const;

/** How an instance can close (ADR-0014 D3, D7). `rejected` is not here: it returns the record to its author. */
export const WORKFLOW_CLOSE_OUTCOMES = [
  'approved',
  'approved_with_comments',
  'noted',
  'deemed_accepted',
  'withdrawn',
] as const;
export type WorkflowCloseOutcome = (typeof WORKFLOW_CLOSE_OUTCOMES)[number];

export const WORKFLOW_INSTANCE_STATUSES = ['open', 'awaiting_resubmission', 'closed'] as const;
export type WorkflowInstanceStatus = (typeof WORKFLOW_INSTANCE_STATUSES)[number];

export const WORKFLOW_STEP_STATUSES = [
  'pending',
  'open',
  'decided',
  'skipped',
  'cancelled',
  'unassignable',
] as const;
export type WorkflowStepStatus = (typeof WORKFLOW_STEP_STATUSES)[number];

/** The class of the record a workflow runs on (ADR-0005 Amendments 2 and 4). It decides which instance tables hold the instance. */
export const WORKFLOW_RECORD_CLASSES = ['wsh', 'grt', 'con'] as const;
export type WorkflowRecordClass = (typeof WORKFLOW_RECORD_CLASSES)[number];

/** Why the owning module may withdraw an instance as the system (ADR-0014 D1). A closed list. */
export const WORKFLOW_SYSTEM_WITHDRAW_REASONS = [
  'source_cleared',
  'reassigned',
  'cancelled',
  'voided',
] as const;
export type WorkflowSystemWithdrawReason = (typeof WORKFLOW_SYSTEM_WITHDRAW_REASONS)[number];

export const WORKFLOW_TIMER_KINDS = ['reminder', 'breach', 'escalation', 'deemed'] as const;
export type WorkflowTimerKind = (typeof WORKFLOW_TIMER_KINDS)[number];

/**
 * The record types that run on the engine. A module adds its type here and registers it with the
 * `WorkflowRegistry`; the API does not start when one of the two is missing.
 */
export const WORKFLOW_ENGINE_RECORD_TYPES: readonly string[] = [
  'submittal',
  'variation',
  'deviation',
  'wir',
  'ncr',
  'closeout_item',
  'closeout_waiver',
  'closeout_due_request',
  'toc',
  'authority_requirement',
];
