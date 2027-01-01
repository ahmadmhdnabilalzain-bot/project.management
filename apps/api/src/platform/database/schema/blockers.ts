import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';
import { AUTHORITY_KINDS } from './tenancy-enums.js';

import {
  BLOCKER_REASON_VALUES,
  BLOCKER_IMPACT_VALUES,
  BLOCKER_STATUS_VALUES,
  BLOCKER_SOURCE_KIND_VALUES,
  BLOCKER_SOURCE_TYPE_VALUES,
  BLOCKER_CAUSE_VALUES,
  BLOCKER_UPDATE_KINDS,
} from './blockers.values.js';

/**
 * The cross-party blocker register (design `docs/design/blocker-register.md`). Both tables are
 * class WSH: the database enforces tenant and project, and the module narrows by party. No column
 * holds money or the id of a contract record (leader ruling R7).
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

export const blockers = pgTable(
  'blockers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    blockedOrgId: uuid('blocked_org_id').notNull(),
    blockingOrgId: uuid('blocking_org_id').notNull(),
    proxyOrgId: uuid('proxy_org_id'),
    reasonCategory: text('reason_category').notNull(),
    causeClass: text('cause_class').notNull(),
    causeAuthorityKind: text('cause_authority_kind'),
    /** Always NULL on a blocker: kept so blockers and delay records share one column set. */
    neutralCause: text('neutral_cause'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    description: text('description'),
    lang: text('lang'),
    locationId: uuid('location_id'),
    wbsNodeId: uuid('wbs_node_id'),
    /** `null` concerns every discipline at the location. */
    discipline: text('discipline'),
    scheduleActivityId: uuid('schedule_activity_id'),
    impactLevel: text('impact_level').notNull(),
    crewIdleCount: integer('crew_idle_count'),
    estimatedDelayDays: numeric('estimated_delay_days', { precision: 4, scale: 1 }),
    neededBy: date('needed_by').notNull(),
    expectedClearDate: date('expected_clear_date'),
    status: text('status').notNull().default('open'),
    acknowledgedAt: instant('acknowledged_at'),
    acknowledgedBy: uuid('acknowledged_by'),
    resolvedAt: instant('resolved_at'),
    resolvedBy: uuid('resolved_by'),
    resolutionBasis: text('resolution_basis'),
    closedAt: instant('closed_at'),
    closedBy: uuid('closed_by'),
    cancelReason: text('cancel_reason'),
    escalationLevel: integer('escalation_level').notNull().default(0),
    hasCost: boolean('has_cost').notNull().default(false),
    sourceKind: text('source_kind').notNull(),
    sourceRefType: text('source_ref_type'),
    sourceRefId: uuid('source_ref_id'),
    clientId: uuid('client_id'),
    /** SHA-256 of the raise request, so a replay with other content is refused (conventions 4.5). */
    clientFingerprint: text('client_fingerprint'),
    workflowInstanceId: uuid('workflow_instance_id'),
    ...actorColumns(),
    createdAt: instant('created_at').notNull().defaultNow(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
    deletedAt: instant('deleted_at'),
  },
  (table) => [
    unique('blockers_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('blockers_ref_uq').on(table.tenantId, table.projectId, table.ref),
    uniqueIndex('blockers_client_uq').on(table.tenantId, table.clientId),
    uniqueIndex('blockers_open_source_uq')
      .on(
        table.tenantId,
        table.projectId,
        table.sourceKind,
        table.sourceRefType,
        table.sourceRefId,
        table.ownerOrgId,
        table.blockedOrgId,
        table.blockingOrgId,
      )
      .where(
        sql`${table.sourceRefId} is not null and ${table.status} in ('open', 'resolved') and ${table.deletedAt} is null`,
      ),
    index('blockers_list_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    index('blockers_cause_idx').on(table.tenantId, table.projectId, table.causeClass, table.status),
    index('blockers_blocked_idx').on(
      table.tenantId,
      table.projectId,
      table.blockedOrgId,
      table.status,
    ),
    index('blockers_blocking_idx').on(
      table.tenantId,
      table.projectId,
      table.blockingOrgId,
      table.status,
    ),
    index('blockers_proxy_idx')
      .on(table.tenantId, table.projectId, table.proxyOrgId, table.status)
      .where(sql`${table.proxyOrgId} is not null`),
    index('blockers_location_idx').on(table.tenantId, table.projectId, table.locationId),
    index('blockers_wbs_idx').on(table.tenantId, table.projectId, table.wbsNodeId),
    index('blockers_needed_by_idx')
      .on(table.tenantId, table.projectId, table.neededBy)
      .where(sql`${table.status} = 'open'`),
    foreignKey({
      name: 'blockers_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'blockers_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'blockers_blocked_org_fk',
      columns: [table.tenantId, table.blockedOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'blockers_blocking_org_fk',
      columns: [table.tenantId, table.blockingOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'blockers_proxy_org_fk',
      columns: [table.tenantId, table.proxyOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'blockers_location_fk',
      columns: [table.tenantId, table.projectId, table.locationId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'blockers_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'blockers'),
    check('blockers_two_parties', sql`${table.blockedOrgId} <> ${table.blockingOrgId}`),
    check(
      'blockers_proxy_is_not_blocking',
      sql`${table.proxyOrgId} is null or ${table.proxyOrgId} <> ${table.blockingOrgId}`,
    ),
    check('blockers_reason_valid', inList(table.reasonCategory, BLOCKER_REASON_VALUES)),
    check('blockers_cause_valid', inList(table.causeClass, BLOCKER_CAUSE_VALUES)),
    check(
      'blockers_cause_authority_valid',
      sql`(${table.causeClass} = 'authority') = (${table.causeAuthorityKind} is not null) and (${table.causeAuthorityKind} is null or ${inList(table.causeAuthorityKind, AUTHORITY_KINDS)})`,
    ),
    check('blockers_no_neutral_cause', sql`${table.neutralCause} is null`),
    check(
      'blockers_title_present',
      sql`length(btrim(coalesce(${table.titleEn}, ''))) > 0 or length(btrim(coalesce(${table.titleAr}, ''))) > 0`,
    ),
    check('blockers_lang_valid', sql`${table.lang} is null or ${table.lang} in ('en', 'ar')`),
    check(
      'blockers_place_present',
      sql`${table.locationId} is not null or ${table.wbsNodeId} is not null`,
    ),
    check(
      'blockers_discipline_valid',
      sql`${table.discipline} is null or ${table.discipline} ~ '^[A-Za-z0-9_-]{1,32}$'`,
    ),
    check('blockers_impact_valid', inList(table.impactLevel, BLOCKER_IMPACT_VALUES)),
    check(
      'blockers_counts_not_negative',
      sql`coalesce(${table.crewIdleCount}, 0) >= 0 and coalesce(${table.estimatedDelayDays}, 0) >= 0 and ${table.escalationLevel} >= 0`,
    ),
    check('blockers_status_valid', inList(table.status, BLOCKER_STATUS_VALUES)),
    check(
      'blockers_resolution_basis_valid',
      sql`${table.resolutionBasis} is null or ${table.resolutionBasis} in ('blocking_org', 'source_cleared')`,
    ),
    check('blockers_source_kind_valid', inList(table.sourceKind, BLOCKER_SOURCE_KIND_VALUES)),
    check(
      'blockers_source_type_valid',
      sql`${table.sourceRefType} is null or ${inList(table.sourceRefType, BLOCKER_SOURCE_TYPE_VALUES)}`,
    ),
    check(
      'blockers_client_fingerprint_valid',
      sql`(${table.clientId} is null) = (${table.clientFingerprint} is null) and (${table.clientFingerprint} is null or ${table.clientFingerprint} ~ '^[0-9a-f]{64}$')`,
    ),
    check(
      'blockers_source_complete',
      sql`(${table.sourceRefType} is null) = (${table.sourceRefId} is null)`,
    ),
    // The hourly job lists open blockers across companies, with their date and no word of them.
    pgPolicy('late_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} = 'open' and ${table.deletedAt} is null`,
    }),
    tenantProjectScope(table),
  ],
).enableRLS();

/** That a blocker was reported late, so that it is reported once. */
export const blockerLateNotices = pgTable(
  'blocker_late_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    blockerId: uuid('blocker_id').notNull(),
    at: instant('at').notNull().defaultNow(),
  },
  (table) => [
    unique('blocker_late_notices_once_uq').on(table.tenantId, table.blockerId),
    foreignKey({
      name: 'blocker_late_notices_blocker_fk',
      columns: [table.tenantId, table.projectId, table.blockerId],
      foreignColumns: [blockers.tenantId, blockers.projectId, blockers.id],
    }).onDelete('restrict'),
    // So that the job lists only what was not reported: ids only.
    pgPolicy('late_notice_for_tick', { for: 'select', to: 'pm_timer', using: sql`true` }),
    tenantProjectScope(table),
  ],
).enableRLS();

/** The append-only history of a blocker (section 2.3). A trigger refuses UPDATE and DELETE. */
export const blockerUpdates = pgTable(
  'blocker_updates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    blockerId: uuid('blocker_id').notNull(),
    kind: text('kind').notNull(),
    note: text('note'),
    lang: text('lang'),
    statusBefore: text('status_before'),
    statusAfter: text('status_after').notNull(),
    clearDateBefore: date('clear_date_before'),
    clearDateAfter: date('clear_date_after'),
    blockingOrgBefore: uuid('blocking_org_before'),
    blockingOrgAfter: uuid('blocking_org_after'),
    byUserId: uuid('by_user_id'),
    at: instant('at').notNull().defaultNow(),
  },
  (table) => [
    index('blocker_updates_history_idx').on(
      table.tenantId,
      table.projectId,
      table.blockerId,
      table.at,
    ),
    foreignKey({
      name: 'blocker_updates_blocker_fk',
      columns: [table.tenantId, table.projectId, table.blockerId],
      foreignColumns: [blockers.tenantId, blockers.projectId, blockers.id],
    }).onDelete('restrict'),
    check('blocker_updates_kind_valid', inList(table.kind, BLOCKER_UPDATE_KINDS)),
    check(
      'blocker_updates_status_valid',
      sql`${inList(table.statusAfter, BLOCKER_STATUS_VALUES)} and (${table.statusBefore} is null or ${inList(table.statusBefore, BLOCKER_STATUS_VALUES)})`,
    ),
    check(
      'blocker_updates_lang_valid',
      sql`${table.lang} is null or ${table.lang} in ('en', 'ar')`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();
