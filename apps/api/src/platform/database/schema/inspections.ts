import {
  CHECKLIST_ANSWERS,
  COMMENT_ACTION_STATUSES,
  INSPECTION_STATUSES,
  SLOT_KINDS,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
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
import { actorForeignKeys } from './actor-keys.js';
import { inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { itpPoints } from './itps.js';
import { organisations } from './organisations.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';
import { users } from './users.js';

/**
 * Work inspection requests (design `docs/design/04-quality.md` §2.4). All five tables are class
 * WSH: the database holds tenant and project, and the module narrows by organisation (§2.2). No
 * column holds money or the id of a contract record.
 */
const instant = (name: string) => timestamp(name, { withTimezone: true });

const tenantProjectScope = (table: {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}) =>
  pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  });

export const inspectionRequests = pgTable(
  'inspection_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The inspecting organisation, set at submit. */
    counterpartOrgId: uuid('counterpart_org_id'),
    disciplineCode: text('discipline_code').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    locationNodeId: uuid('location_node_id').notNull(),
    /** R-52: set exactly when no plan point is named. */
    noItpReason: text('no_itp_reason'),
    itpPointId: uuid('itp_point_id'),
    status: text('status').notNull().default('draft'),
    currentAttemptNo: integer('current_attempt_no').notNull().default(1),
    workflowInstanceId: uuid('workflow_instance_id'),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by').notNull(),
    createdAt: instant('created_at').notNull().defaultNow(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('inspection_requests_tenant_project_id_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    unique('inspection_requests_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('inspection_requests_list_idx').on(
      table.tenantId,
      table.projectId,
      table.createdAt,
      table.id,
    ),
    index('inspection_requests_queue_idx').on(
      table.tenantId,
      table.projectId,
      table.counterpartOrgId,
      table.status,
    ),
    index('inspection_requests_owner_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.status,
    ),
    index('inspection_requests_location_idx').on(
      table.tenantId,
      table.projectId,
      table.locationNodeId,
    ),
    index('inspection_requests_wbs_idx').on(table.tenantId, table.projectId, table.wbsNodeId),
    foreignKey({
      name: 'inspection_requests_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'inspection_requests_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'inspection_requests_counterpart_fk',
      columns: [table.tenantId, table.counterpartOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'inspection_requests_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'inspection_requests_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'inspection_requests'),
    check('inspection_requests_status_valid', inList(table.status, INSPECTION_STATUSES)),
    check(
      'inspection_requests_point_or_reason',
      sql`(${table.itpPointId} is null) = (coalesce(length(btrim(${table.noItpReason})), 0) > 0)`,
    ),
    index('inspection_requests_point_idx').on(table.tenantId, table.projectId, table.itpPointId),
    foreignKey({
      name: 'inspection_requests_point_fk',
      columns: [table.tenantId, table.projectId, table.itpPointId],
      foreignColumns: [itpPoints.tenantId, itpPoints.projectId, itpPoints.id],
    }).onDelete('restrict'),
    check('inspection_requests_attempt_positive', sql`${table.currentAttemptNo} >= 1`),
    tenantProjectScope(table),
  ],
).enableRLS();

const childColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
});

interface ChildTable {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

const userKey = (table: ChildTable, column: AnyPgColumn, name: string) =>
  foreignKey({
    name,
    columns: [table.tenantId, column],
    foreignColumns: [users.tenantId, users.id],
  });

/** One row for each submission cycle; attempt n is workflow cycle n. */
export const inspectionAttempts = pgTable(
  'inspection_attempts',
  {
    ...childColumns(),
    requestId: uuid('request_id').notNull(),
    attemptNo: integer('attempt_no').notNull(),
    notes: text('notes'),
    lang: text('lang').notNull(),
    submittedBy: uuid('submitted_by'),
    submittedAt: instant('submitted_at'),
    result: text('result'),
    resultComment: text('result_comment'),
    inspectedBy: uuid('inspected_by'),
    inspectedAt: instant('inspected_at'),
    /** Why an attempt went back incomplete, and when: a return is not a result. */
    returnedReason: text('returned_reason'),
    /** The request's reason as it was sent: a redraft may reword it before anyone may know. */
    sentNoItpReason: text('sent_no_itp_reason'),
    returnedAt: instant('returned_at'),
  },
  (table) => [
    unique('inspection_attempts_tenant_project_id_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    unique('inspection_attempts_no_uq').on(
      table.tenantId,
      table.projectId,
      table.requestId,
      table.attemptNo,
    ),
    foreignKey({
      name: 'inspection_attempts_request_fk',
      columns: [table.tenantId, table.projectId, table.requestId],
      foreignColumns: [
        inspectionRequests.tenantId,
        inspectionRequests.projectId,
        inspectionRequests.id,
      ],
    }).onDelete('restrict'),
    userKey(table, table.submittedBy, 'inspection_attempts_submitter_fk'),
    userKey(table, table.inspectedBy, 'inspection_attempts_inspector_fk'),
    check('inspection_attempts_lang_valid', inList(table.lang, ['en', 'ar'])),
    check(
      'inspection_attempts_result_valid',
      inList(table.result, ['approved', 'approved_with_comments', 'rejected']),
    ),
    check(
      'inspection_attempts_not_own_work',
      sql`${table.inspectedBy} is null or ${table.inspectedBy} <> ${table.submittedBy}`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();

const attemptKey = (table: ChildTable & { readonly attemptId: AnyPgColumn }, name: string) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId, table.attemptId],
    foreignColumns: [
      inspectionAttempts.tenantId,
      inspectionAttempts.projectId,
      inspectionAttempts.id,
    ],
  }).onDelete('restrict');

/** The booking history, append only. */
export const inspectionSlots = pgTable(
  'inspection_slots',
  {
    ...childColumns(),
    attemptId: uuid('attempt_id').notNull(),
    seq: integer('seq').notNull(),
    kind: text('kind').notNull(),
    startsAt: instant('starts_at').notNull(),
    endsAt: instant('ends_at').notNull(),
    actorId: uuid('actor_id').notNull(),
    actorOrgId: uuid('actor_org_id').notNull(),
    at: instant('at').notNull(),
  },
  (table) => [
    unique('inspection_slots_seq_uq').on(table.tenantId, table.attemptId, table.seq),
    // At most one agreed time for an attempt: two acceptances at once cannot both win.
    uniqueIndex('inspection_slots_agreed_uq')
      .on(table.tenantId, table.attemptId)
      .where(sql`${table.kind} in ('accepted', 'confirmed')`),
    attemptKey(table, 'inspection_slots_attempt_fk'),
    userKey(table, table.actorId, 'inspection_slots_actor_fk'),
    foreignKey({
      name: 'inspection_slots_org_fk',
      columns: [table.tenantId, table.actorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check('inspection_slots_kind_valid', inList(table.kind, SLOT_KINDS)),
    check('inspection_slots_order', sql`${table.endsAt} > ${table.startsAt}`),
    tenantProjectScope(table),
  ],
).enableRLS();

export const inspectionChecklistItems = pgTable(
  'inspection_checklist_items',
  {
    ...childColumns(),
    attemptId: uuid('attempt_id').notNull(),
    itemKey: text('item_key').notNull(),
    position: integer('position').notNull(),
    textEn: text('text_en').notNull(),
    textAr: text('text_ar').notNull(),
    mandatory: boolean('mandatory').notNull(),
    requesterAnswer: text('requester_answer').notNull().default('unanswered'),
    requesterNaReason: text('requester_na_reason'),
    inspectorAnswer: text('inspector_answer').notNull().default('unanswered'),
    inspectorNaReason: text('inspector_na_reason'),
    inspectorComment: text('inspector_comment'),
  },
  (table) => [
    unique('inspection_checklist_items_key_uq').on(table.tenantId, table.attemptId, table.itemKey),
    attemptKey(table, 'inspection_checklist_items_attempt_fk'),
    check(
      'inspection_checklist_items_requester_valid',
      inList(table.requesterAnswer, CHECKLIST_ANSWERS),
    ),
    check(
      'inspection_checklist_items_inspector_valid',
      inList(table.inspectorAnswer, CHECKLIST_ANSWERS),
    ),
    // R-7: "not applicable" says why.
    check(
      'inspection_checklist_items_requester_reason',
      sql`${table.requesterAnswer} <> 'na' or length(btrim(coalesce(${table.requesterNaReason}, ''))) > 0`,
    ),
    check(
      'inspection_checklist_items_inspector_reason',
      sql`${table.inspectorAnswer} <> 'na' or length(btrim(coalesce(${table.inspectorNaReason}, ''))) > 0`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();

/** What an approval with comments asks to have done. Issued by the result, drafted before it. */
export const wirCommentActions = pgTable(
  'wir_comment_actions',
  {
    ...childColumns(),
    attemptId: uuid('attempt_id').notNull(),
    text: text('text').notNull(),
    lang: text('lang').notNull(),
    dueOn: date('due_on').notNull(),
    status: text('status').notNull().default('open'),
    issuedAt: instant('issued_at'),
    doneBy: uuid('done_by'),
    doneAt: instant('done_at'),
    acceptedBy: uuid('accepted_by'),
    acceptedAt: instant('accepted_at'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    index('wir_comment_actions_attempt_idx').on(table.tenantId, table.attemptId),
    attemptKey(table, 'wir_comment_actions_attempt_fk'),
    userKey(table, table.doneBy, 'wir_comment_actions_done_fk'),
    userKey(table, table.acceptedBy, 'wir_comment_actions_accepted_fk'),
    check('wir_comment_actions_status_valid', inList(table.status, COMMENT_ACTION_STATUSES)),
    check('wir_comment_actions_lang_valid', inList(table.lang, ['en', 'ar'])),
    check(
      'wir_comment_actions_not_own_work',
      sql`${table.acceptedBy} is null or ${table.acceptedBy} <> ${table.doneBy}`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();

/** The record behind a released hold point (E-28, P-01). Written once, never changed. */
export const holdPointReleases = pgTable(
  'hold_point_releases',
  {
    ...childColumns(),
    requestId: uuid('request_id').notNull(),
    attemptId: uuid('attempt_id').notNull(),
    itpPointId: uuid('itp_point_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    releasedBy: uuid('released_by').notNull(),
    releasedAt: instant('released_at').notNull(),
    signatureEventId: uuid('signature_event_id').notNull(),
  },
  (table) => [
    unique('hold_point_releases_point_uq').on(table.tenantId, table.projectId, table.itpPointId),
    index('hold_point_releases_request_idx').on(table.tenantId, table.projectId, table.requestId),
    index('hold_point_releases_attempt_idx').on(table.tenantId, table.projectId, table.attemptId),
    foreignKey({
      name: 'hold_point_releases_request_fk',
      columns: [table.tenantId, table.projectId, table.requestId],
      foreignColumns: [
        inspectionRequests.tenantId,
        inspectionRequests.projectId,
        inspectionRequests.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'hold_point_releases_attempt_fk',
      columns: [table.tenantId, table.projectId, table.attemptId],
      foreignColumns: [
        inspectionAttempts.tenantId,
        inspectionAttempts.projectId,
        inspectionAttempts.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'hold_point_releases_point_fk',
      columns: [table.tenantId, table.projectId, table.itpPointId],
      foreignColumns: [itpPoints.tenantId, itpPoints.projectId, itpPoints.id],
    }).onDelete('restrict'),
    userKey(table, table.releasedBy, 'hold_point_releases_releaser_fk'),
    tenantProjectScope(table),
  ],
).enableRLS();
