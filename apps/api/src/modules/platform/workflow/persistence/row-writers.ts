import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { DecisionState, StepState, TimerState, WorkflowState } from '../domain/state.js';
import type { TimerScope } from './instance-repository.js';
import { classKeyColumns } from './row-mappers.js';
import { insertRow, jsonb } from './sql.js';
import { type ClassKey, TABLE_FAMILIES } from './tables.js';

/** Inserts of the rows a transition creates: steps, decisions and timers. One function per table family member, no logic beyond column mapping. */

export async function insertStep(
  tx: TenantTransaction,
  key: ClassKey,
  state: WorkflowState,
  step: StepState,
): Promise<void> {
  await insertRow(tx, TABLE_FAMILIES[key.recordClass].step, {
    id: step.id,
    tenant_id: state.tenantId,
    project_id: state.projectId,
    instance_id: state.id,
    step_key: step.key,
    stage_index: step.stageIndex,
    cycle: step.cycle,
    // A step is only ever inserted for the cycle now running.
    template_version: state.templateVersion,
    status: step.status,
    candidates: jsonb(step.candidates),
    opened_at: step.openedAt,
    due_at: step.dueAt,
    outcome: step.outcome,
    decided_by: step.decidedBy,
    decided_at: step.decidedAt,
    reminders_fired: step.remindersFired,
    breach_level: step.breachLevel,
    deemed_withheld_at: step.deemedWithheldAt,
    row_version: step.rowVersion,
    awaiting_since: step.awaitingSince,
    remaining_business_ms: step.remainingBusinessMs,
    clarifications: jsonb(step.clarifications),
    ...classKeyColumns(key, state),
  });
}

export async function insertDecision(
  tx: TenantTransaction,
  key: ClassKey,
  state: WorkflowState,
  decision: DecisionState,
): Promise<void> {
  await insertRow(tx, TABLE_FAMILIES[key.recordClass].decision, {
    id: decision.id,
    tenant_id: state.tenantId,
    project_id: state.projectId,
    instance_id: state.id,
    step_id: decision.stepId,
    step_key: decision.stepKey,
    cycle: decision.cycle,
    actor_id: decision.actorId,
    acting_for_user_id: decision.actingForId,
    actor_organisation_id: decision.actorOrganisationId,
    outcome: decision.outcome,
    has_text: decision.hasText,
    comment: decision.comment,
    signature_event_id: decision.signatureEventId,
    decided_at: decision.decidedAt,
    ...classKeyColumns(key, state),
  });
}

export async function insertTimer(
  tx: TenantTransaction,
  key: ClassKey,
  state: WorkflowState,
  timer: TimerState,
  scope: TimerScope,
): Promise<void> {
  await insertRow(tx, TABLE_FAMILIES[key.recordClass].timer, {
    id: timer.id,
    tenant_id: state.tenantId,
    project_id: state.projectId,
    instance_id: state.id,
    step_id: timer.stepId,
    kind: timer.kind,
    level: timer.level,
    fire_at: timer.fireAt,
    status: timer.status,
    party_org_id: scope.partyOrgId,
    participant_id: scope.participantId,
    ...classKeyColumns(key, state),
  });
}
