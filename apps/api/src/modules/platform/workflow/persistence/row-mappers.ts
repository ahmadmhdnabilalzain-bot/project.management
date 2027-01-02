import type { WorkflowRecordClass } from '@pm/contracts';
import { WORKFLOW_RULES, WorkflowRuleError } from '../domain/errors.js';
import type { DecisionState, StepState, TimerState, WorkflowState } from '../domain/state.js';
import type { InstanceLink, InstanceRef } from './instance-repository.js';
import type { ClassKey } from './tables.js';

/** Maps database rows to the engine's state types, and builds the class-key columns of a child row. */

export type Row = Record<string, unknown>;

export const asDate = (value: unknown): Date | null =>
  value === null || value === undefined ? null : new Date(value as string | Date);
export const asNumber = (value: unknown): number => Number(value);

export function toStep(row: Row): StepState {
  return {
    id: row['id'] as string,
    key: row['step_key'] as string,
    stageIndex: asNumber(row['stage_index']),
    cycle: asNumber(row['cycle']),
    status: row['status'] as StepState['status'],
    candidates: row['candidates'] as StepState['candidates'],
    openedAt: asDate(row['opened_at']),
    dueAt: asDate(row['due_at']),
    outcome: row['outcome'] as StepState['outcome'],
    decidedBy: row['decided_by'] as string | null,
    decidedAt: asDate(row['decided_at']),
    remindersFired: asNumber(row['reminders_fired']),
    breachLevel: asNumber(row['breach_level']),
    deemedWithheldAt: asDate(row['deemed_withheld_at']),
    rowVersion: asNumber(row['row_version']),
    awaitingSince: asDate(row['awaiting_since']),
    remainingBusinessMs:
      row['remaining_business_ms'] === null ? null : asNumber(row['remaining_business_ms']),
    clarifications: row['clarifications'] as StepState['clarifications'],
  };
}

export function toDecision(row: Row): DecisionState {
  return {
    id: row['id'] as string,
    stepId: row['step_id'] as string,
    stepKey: row['step_key'] as string,
    cycle: asNumber(row['cycle']),
    actorId: row['actor_id'] as string | null,
    actingForId: row['acting_for_user_id'] as string | null,
    actorOrganisationId: row['actor_organisation_id'] as string | null,
    outcome: row['outcome'] as DecisionState['outcome'],
    signatureEventId: row['signature_event_id'] as string | null,
    comment: row['comment'] as string | null,
    hasText: row['has_text'] as boolean,
    decidedAt: new Date(row['decided_at'] as string | Date),
  };
}

export function toTimer(row: Row): TimerState {
  return {
    id: row['id'] as string,
    stepId: row['step_id'] as string,
    kind: row['kind'] as TimerState['kind'],
    level: asNumber(row['level']),
    fireAt: new Date(row['fire_at'] as string | Date),
    status: row['status'] as TimerState['status'],
  };
}

export function toInstance(
  row: Row,
  steps: StepState[],
  decisions: DecisionState[],
  timers: TimerState[],
): WorkflowState {
  return {
    id: row['id'] as string,
    tenantId: row['tenant_id'] as string,
    projectId: row['project_id'] as string,
    recordType: row['record_type'] as string,
    recordId: row['record_id'] as string,
    templateKey: row['template_key'] as string,
    templateVersion: asNumber(row['template_version']),
    cycle: asNumber(row['cycle']),
    status: row['status'] as WorkflowState['status'],
    closeOutcome: row['close_outcome'] as WorkflowState['closeOutcome'],
    decisiveOutcome: row['decisive_outcome'] as WorkflowState['decisiveOutcome'],
    closedBy: row['closed_by'] as WorkflowState['closedBy'],
    closeReasonCode: row['close_reason_code'] as WorkflowState['closeReasonCode'],
    submitterId: row['submitter_id'] as string,
    submitterOrganisationId: row['submitter_organisation_id'] as string,
    submitterIds: row['submitter_ids'] as readonly string[],
    priorActors: row['prior_actors'] as WorkflowState['priorActors'],
    factsPublic: row['facts_public'] as WorkflowState['factsPublic'],
    plan: row['plan'] as WorkflowState['plan'],
    extraConstraints: row['extra_constraints'] as WorkflowState['extraConstraints'],
    deemedProvision: row['deemed_provision'] as boolean,
    steps,
    decisions,
    timers,
    rowVersion: asNumber(row['row_version']),
    previousInstanceId: row['previous_instance_id'] as string | null,
  };
}

/** The columns a child row repeats from its instance so its class policy is self-contained. */
export function classKeyColumns(key: ClassKey, state: WorkflowState): Record<string, string> {
  switch (key.recordClass) {
    case 'wsh':
      return {};
    case 'grt':
      return { record_type: state.recordType, record_id: state.recordId };
    case 'con':
      if (key.contractId === null) {
        throw new Error('A CON instance needs its contract id.');
      }
      return { contract_id: key.contractId };
  }
}

function toRef(row: Row): InstanceRef {
  const recordClass = row['instance_class'] as WorkflowRecordClass;
  return {
    key: { recordClass, contractId: (row['contract_id'] as string | null) ?? null },
    id: row['id'] as string,
    recordType: row['record_type'] as string,
    recordId: row['record_id'] as string,
  };
}

export function refFromRow(row: Row | undefined): InstanceRef | null {
  return row === undefined ? null : toRef(row);
}

export function linkFromRow(row: Row): InstanceLink {
  return {
    ...toRef(row),
    status: row['status'] as WorkflowState['status'],
    previousInstanceId: row['previous_instance_id'] as string | null,
    templateKey: row['template_key'] as string,
    submitterIds: row['submitter_ids'] as readonly string[],
  };
}

export function assertChanged(changed: boolean, what: string): void {
  if (!changed) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.staleVersion,
      `The workflow ${what} was changed by another request.`,
    );
  }
}
