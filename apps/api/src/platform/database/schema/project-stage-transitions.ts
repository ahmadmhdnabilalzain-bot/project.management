import { PROJECT_STAGES } from '@pm/policy';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { inList } from './common.js';
import { projects } from './projects.js';
import { tenants } from './tenants.js';

export const STAGE_REASON_CODES = ['guard_met', 'reopened', 'opening'] as const;
export type StageReasonCode = (typeof STAGE_REASON_CODES)[number];

/**
 * Every move of a project's stage, append-only (tender design section 2.1). Inserting a row is the
 * only way to move `projects.stage`: a trigger checks the move and applies it, so the stage and
 * its history cannot disagree.
 */
export const projectStageTransitions = pgTable(
  'project_stage_transitions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    fromStage: text('from_stage').notNull(),
    toStage: text('to_stage').notNull(),
    reasonCode: text('reason_code').notNull(),
    reason: text('reason'),
    /** The record that met the guard, for example the issued tender or the contract. */
    evidenceKind: text('evidence_kind').notNull(),
    evidenceId: uuid('evidence_id').notNull(),
    /** Null when the platform moved the stage itself. */
    changedBy: uuid('changed_by'),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'project_stage_transitions_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    index('project_stage_transitions_project_idx').on(
      table.tenantId,
      table.projectId,
      table.changedAt,
    ),
    check('project_stage_transitions_from_valid', inList(table.fromStage, PROJECT_STAGES)),
    check('project_stage_transitions_to_valid', inList(table.toStage, PROJECT_STAGES)),
    check(
      'project_stage_transitions_reason_code_valid',
      inList(table.reasonCode, STAGE_REASON_CODES),
    ),
    // The legal moves. Only `tender` to `design` goes back, and only as a reopening. An opening
    // leaves `appointment` for any stage; nothing returns there, so it can only be the first move.
    // It may also leave `design` forward, where the move trigger allows it only straight after G1.
    check(
      'project_stage_transitions_move_legal',
      sql`(${table.fromStage}, ${table.toStage}, ${table.reasonCode}) in (('appointment', 'design', 'guard_met'), ('design', 'tender', 'guard_met'), ('tender', 'award', 'guard_met'), ('award', 'construction', 'guard_met'), ('construction', 'handover', 'guard_met'), ('tender', 'design', 'reopened')) or (${table.fromStage} = 'appointment' and ${table.toStage} <> 'appointment' and ${table.reasonCode} = 'opening') or (${table.fromStage} = 'design' and ${table.toStage} in ('tender', 'award', 'construction', 'handover') and ${table.reasonCode} = 'opening')`,
    ),
    check(
      'project_stage_transitions_reason_required',
      sql`${table.reasonCode} = 'guard_met' or length(btrim(coalesce(${table.reason}, ''))) > 0`,
    ),
    check(
      'project_stage_transitions_reason_length',
      sql`${table.reason} is null or char_length(${table.reason}) <= 500`,
    ),
    check(
      'project_stage_transitions_evidence_kind_valid',
      sql`${table.evidenceKind} ~ '^[a-z][a-z_]{1,39}$'`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
