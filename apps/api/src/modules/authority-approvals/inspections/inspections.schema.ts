/**
 * Authority inspection visits (authority design §2.6, slice M12-3a), class WSH: every member of the
 * project sees a visit, its attendees and what the authority asked for (L-045). No amount lives
 * here: fines and fees have their own tables.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { attachments } from '../../../platform/database/schema/attachments.js';
import { inList } from '../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { authorityRequirements } from '../authority-requirements.schema.js';
import { VISIT_RESULTS, VISIT_STATUSES } from '../domain/inspection.js';

export const AUTHORITY_KINDS_OF_VISIT = [
  'municipality',
  'civil_defence',
  'hse_authority',
  'utility',
  'survey',
  'other',
] as const;
export const VISIT_INITIATORS = ['requested', 'unannounced'] as const;
export const ATTENDEE_SIDES = ['contractor', 'consultant', 'authority', 'other'] as const;
export const ACTION_SEVERITIES = ['minor', 'major', 'critical'] as const;
export const ACTION_STATUSES = ['open', 'done', 'closed'] as const;
export const VISIT_NOTICES = ['booked', 'window_open', 'window_ending'] as const;

export const projectScope = (table: {
  readonly tenantId: Parameters<typeof inList>[0];
  readonly projectId: Parameters<typeof inList>[0];
}) =>
  pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  });

export const rowHead = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const rowTail = () => ({
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').notNull(),
  rowVersion: integer('row_version').notNull().default(1),
});

export const authorityInspections = pgTable(
  'authority_inspections',
  {
    ...rowHead(),
    ref: text('ref').notNull(),
    seq: integer('seq').notNull(),
    authorityKey: text('authority_key').notNull(),
    authorityKind: text('authority_kind').notNull(),
    inspectionType: text('inspection_type').notNull(),
    inspectionTypeNote: text('inspection_type_note'),
    initiator: text('initiator').notNull(),
    requestedByUserId: uuid('requested_by_user_id').notNull(),
    scheduledStart: timestamp('scheduled_start', { withTimezone: true }),
    scheduledEnd: timestamp('scheduled_end', { withTimezone: true }),
    /** The period the authority gave instead of a time (L-061). */
    windowStart: date('window_start'),
    windowEnd: date('window_end'),
    /** The company that receives the visit: the main contractor (L-061). */
    hostOrgId: uuid('host_org_id').notNull(),
    /**
     * Who asked for the visit. A record only: nothing is decided by it. A take-over changes
     * `hostOrgId` and keeps this, so it may name a person of a former host.
     */
    hostUserId: uuid('host_user_id').notNull(),
    status: text('status').notNull(),
    result: text('result'),
    resultReason: text('result_reason'),
    resultRecordedAt: timestamp('result_recorded_at', { withTimezone: true }),
    resultRecordedBy: uuid('result_recorded_by'),
    /** The second person who accepted the report of a pass, where the item needs that. */
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: uuid('accepted_by'),
    authorityReference: text('authority_reference'),
    reportAttachmentId: uuid('report_attachment_id'),
    originalInspectionId: uuid('original_inspection_id'),
    chainRootId: uuid('chain_root_id').notNull(),
    attemptNo: integer('attempt_no').notNull().default(1),
    locationNodeId: uuid('location_node_id').notNull(),
    wbsNodeId: uuid('wbs_node_id'),
    requirementId: uuid('requirement_id'),
    cancelReason: text('cancel_reason'),
    ...rowTail(),
  },
  (table) => [
    check(
      'authority_inspections_window_whole',
      sql`(${table.windowStart} is null) = (${table.windowEnd} is null) and ${table.windowEnd} >= ${table.windowStart}`,
    ),
    // The job lists what is booked for a period: ids and dates, never the words of a visit.
    pgPolicy('visit_period_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} = 'scheduled' and ${table.windowStart} is not null and ${table.scheduledStart} is null`,
    }),
    unique('authority_inspections_tenant_project_id_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    unique('authority_inspections_seq_uq').on(table.tenantId, table.projectId, table.seq),
    unique('authority_inspections_attempt_uq').on(
      table.tenantId,
      table.projectId,
      table.chainRootId,
      table.attemptNo,
    ),
    foreignKey({
      name: 'authority_inspections_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_inspections_host_org_fk',
      columns: [table.tenantId, table.hostOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_inspections_original_fk',
      columns: [table.tenantId, table.projectId, table.originalInspectionId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_inspections_requirement_fk',
      columns: [table.tenantId, table.projectId, table.requirementId],
      foreignColumns: [
        authorityRequirements.tenantId,
        authorityRequirements.projectId,
        authorityRequirements.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_inspections_report_fk',
      columns: [table.reportAttachmentId],
      foreignColumns: [attachments.id],
    }).onDelete('restrict'),
    index('authority_inspections_status_idx').on(
      table.tenantId,
      table.projectId,
      table.status,
      table.scheduledStart,
    ),
    index('authority_inspections_requirement_idx').on(
      table.tenantId,
      table.projectId,
      table.requirementId,
    ),
    index('authority_inspections_location_idx').on(
      table.tenantId,
      table.projectId,
      table.locationNodeId,
      table.inspectionType,
    ),
    index('authority_inspections_original_idx').on(
      table.tenantId,
      table.projectId,
      table.originalInspectionId,
    ),
    index('authority_inspections_host_org_idx').on(table.tenantId, table.hostOrgId),
    index('authority_inspections_report_idx').on(table.reportAttachmentId),
    check('authority_inspections_status_valid', inList(table.status, VISIT_STATUSES)),
    check('authority_inspections_result_valid', inList(table.result, VISIT_RESULTS)),
    check(
      'authority_inspections_kind_valid',
      inList(table.authorityKind, AUTHORITY_KINDS_OF_VISIT),
    ),
    check('authority_inspections_initiator_valid', inList(table.initiator, VISIT_INITIATORS)),
    check(
      'authority_inspections_acceptance',
      sql`(${table.acceptedBy} is null) = (${table.acceptedAt} is null) and (${table.acceptedBy} is null or ${table.acceptedBy} <> ${table.resultRecordedBy})`,
    ),
    check(
      'authority_inspections_result_with_status',
      sql`(${table.result} is null) = (${table.status} <> 'result_recorded')`,
    ),
    check(
      'authority_inspections_booked_has_time',
      sql`${table.status} not in ('scheduled', 'held') or ${table.scheduledStart} is not null or ${table.windowStart} is not null`,
    ),
    check(
      'authority_inspections_slot_in_order',
      sql`${table.scheduledEnd} is null or ${table.scheduledEnd} >= ${table.scheduledStart}`,
    ),
    check(
      'authority_inspections_cancel_reasoned',
      sql`${table.status} <> 'cancelled' or ${table.cancelReason} is not null`,
    ),
    check('authority_inspections_attempt_positive', sql`${table.attemptNo} >= 1`),
    projectScope(table),
  ],
).enableRLS();

/** Who was there. No person of an authority is named: the report is the record. */
export const authorityInspectionAttendees = pgTable(
  'authority_inspection_attendees',
  {
    ...rowHead(),
    inspectionId: uuid('inspection_id').notNull(),
    side: text('side').notNull(),
    orgId: uuid('org_id'),
    userId: uuid('user_id'),
    roleLabel: text('role_label'),
    attended: boolean('attended'),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'authority_inspection_attendees_inspection_fk',
      columns: [table.tenantId, table.projectId, table.inspectionId],
      foreignColumns: [
        authorityInspections.tenantId,
        authorityInspections.projectId,
        authorityInspections.id,
      ],
    }).onDelete('restrict'),
    index('authority_inspection_attendees_inspection_idx').on(
      table.tenantId,
      table.projectId,
      table.inspectionId,
    ),
    check('authority_inspection_attendees_side_valid', inList(table.side, ATTENDEE_SIDES)),
    check(
      'authority_inspection_attendees_named',
      sql`${table.orgId} is not null or ${table.roleLabel} is not null`,
    ),
    check(
      'authority_inspection_attendees_authority_unnamed',
      sql`${table.side} <> 'authority' or ${table.userId} is null`,
    ),
    projectScope(table),
  ],
).enableRLS();

/** One comment of the authority, and who puts it right (the R-51 pattern). */
export const authorityInspectionActions = pgTable(
  'authority_inspection_actions',
  {
    ...rowHead(),
    inspectionId: uuid('inspection_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    text: text('text').notNull(),
    language: text('language').notNull(),
    severity: text('severity').notNull(),
    assignedOrgId: uuid('assigned_org_id').notNull(),
    assignedUserId: uuid('assigned_user_id'),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    /** The run of the approval engine that carries the work items of this action. */
    workflowInstanceId: uuid('workflow_instance_id'),
    status: text('status').notNull().default('open'),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: uuid('done_by'),
    /** Everyone who ever marked it done: none of them confirms it, also after it was sent back. */
    doneUserIds: uuid('done_user_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by'),
    ...rowTail(),
  },
  (table) => [
    foreignKey({
      name: 'authority_inspection_actions_inspection_fk',
      columns: [table.tenantId, table.projectId, table.inspectionId],
      foreignColumns: [
        authorityInspections.tenantId,
        authorityInspections.projectId,
        authorityInspections.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_inspection_actions_assigned_org_fk',
      columns: [table.tenantId, table.assignedOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    index('authority_inspection_actions_inspection_idx').on(
      table.tenantId,
      table.projectId,
      table.inspectionId,
    ),
    index('authority_inspection_actions_assigned_org_idx').on(table.tenantId, table.assignedOrgId),
    check('authority_inspection_actions_severity_valid', inList(table.severity, ACTION_SEVERITIES)),
    check('authority_inspection_actions_status_valid', inList(table.status, ACTION_STATUSES)),
    check('authority_inspection_actions_text_present', sql`length(btrim(${table.text})) > 0`),
    check(
      'authority_inspection_actions_done_recorded',
      sql`(${table.status} = 'open') = (${table.doneBy} is null)`,
    ),
    check(
      'authority_inspection_actions_closed_recorded',
      sql`(${table.status} = 'closed') = (${table.closedBy} is not null)`,
    ),
    // The one who did the work does not sign it off (spec 01 R-54).
    check(
      'authority_inspection_actions_closer_differs',
      sql`${table.closedBy} is null or (${table.closedBy} <> ${table.doneBy} and not ${table.closedBy} = any(${table.doneUserIds}))`,
    ),
    projectScope(table),
  ],
).enableRLS();

export type InspectionRow = typeof authorityInspections.$inferSelect;
export type InspectionAttendeeRow = typeof authorityInspectionAttendees.$inferSelect;
export type InspectionActionRow = typeof authorityInspectionActions.$inferSelect;

/** A notice that was sent. A period's notices are sent once for its dates, a booking's each time. */
export const authorityVisitNotices = pgTable(
  'authority_visit_notices',
  {
    ...rowHead(),
    inspectionId: uuid('inspection_id').notNull(),
    notice: text('notice').notNull(),
    windowStart: date('window_start'),
    windowEnd: date('window_end'),
  },
  (table) => [
    uniqueIndex('authority_visit_notices_period_once_uq')
      .on(table.tenantId, table.inspectionId, table.notice, table.windowStart, table.windowEnd)
      .where(sql`${table.notice} <> 'booked'`),
    foreignKey({
      name: 'authority_visit_notices_inspection_fk',
      columns: [table.tenantId, table.projectId, table.inspectionId],
      foreignColumns: [
        authorityInspections.tenantId,
        authorityInspections.projectId,
        authorityInspections.id,
      ],
    }).onDelete('restrict'),
    check('authority_visit_notices_notice_valid', inList(table.notice, VISIT_NOTICES)),
    pgPolicy('visit_notice_for_tick', { for: 'select', to: 'pm_timer', using: sql`true` }),
    projectScope(table),
  ],
).enableRLS();
