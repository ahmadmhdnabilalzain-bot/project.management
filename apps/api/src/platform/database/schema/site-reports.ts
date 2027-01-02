import type { DsrAmendmentChange } from '@pm/contracts';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  DSR_MANPOWER_SOURCES,
  DSR_SECTION_STATUSES,
  DSR_SITE_STATUSES,
  DSR_STATUSES,
  DSR_WEATHER_BASES,
  MAX_DSR_TEXT_LENGTH,
  WEATHER_EVENTS,
  DSR_EQUIPMENT_STATUSES,
  DSR_NOTE_KINDS,
  DSR_BLOCKER_ROLES,
  DSR_GAP_AUDIENCES,
  DSR_VISITOR_LIMITS,
  PARTY_CLASSES,
  MAX_DSR_EQUIPMENT_QUANTITY,
  PLANT_CATEGORIES,
  AUTHORITY_KINDS,
  BLOCKER_CAUSE_CLASSES,
  HINDRANCE_CATEGORIES,
  HINDRANCE_NEUTRAL_CAUSES,
  HINDRANCE_WEATHER_EVENTS,
} from '@pm/contracts';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { users } from './users.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';

const WHOLE_SITE = `'00000000-0000-0000-0000-000000000000'::uuid`;

const tenantProjectScope = (tenantId: unknown, projectId: unknown) => {
  const scoped = sql`${tenantId} = ${currentTenantId} and ${projectId} = ${currentProjectId}`;
  return pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: scoped,
    withCheck: scoped,
  });
};

/** The bound organisation takes part in the bound project, with a login, in one of these states. */
const boundPartyIs = (statuses: string) =>
  sql`exists (select 1 from participants p where p.tenant_id = ${currentTenantId} and p.project_id = ${currentProjectId} and p.organisation_id = ${currentPartyOrgId} and p.status in (${sql.raw(statuses)}) and p.access_mode = 'user' and p.deleted_at is null)`;

/** The bound organisation is active and compiles this report. */
const compilesReport = (reportId: AnyPgColumn) =>
  sql`${boundPartyIs(`'active'`)} and exists (select 1 from daily_site_reports r where r.tenant_id = ${currentTenantId} and r.id = ${reportId} and r.owner_org_id = ${currentPartyOrgId})`;

const textWithin = (column: AnyPgColumn): SQL =>
  sql`${column} is null or (length(${column}) between 1 and ${sql.raw(String(MAX_DSR_TEXT_LENGTH))} and ${column} ~ '[^[:space:]]')`;

const hoursColumn = (name: string) =>
  numeric(name, { precision: 7, scale: 1, mode: 'number' }).notNull().default(0);

const stamps = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  rowVersion: integer('row_version').notNull().default(1),
  ...actorColumns(),
});

/**
 * The daily site report of one reporting organisation for one site day and place (design 03
 * section 2.4). The family is `WSH`: who reads which part, and that nobody else reads a draft, is
 * the visibility the API puts on every query (section 2.2). The database holds who writes what and
 * that a locked report never changes (triggers of migration `M06-6a`).
 */
export const dailySiteReports = pgTable(
  'daily_site_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    reportDate: date('report_date').notNull(),
    /** A level plot, zone or building; null is the whole site. */
    locationId: uuid('location_id'),
    locationKey: uuid('location_key')
      .notNull()
      .generatedAlwaysAs(sql.raw(`coalesce(location_id, ${WHOLE_SITE})`)),
    ref: text('ref').notNull(),
    status: text('status').notNull().default('draft'),
    siteStatus: text('site_status'),
    stopReason: text('stop_reason'),
    workingHoursStart: time('working_hours_start'),
    workingHoursEnd: time('working_hours_end'),
    summaryText: text('summary_text'),
    lang: text('lang').notNull().default('en'),
    weatherBasis: text('weather_basis'),
    lateEntry: boolean('late_entry').notNull().default(false),
    lateReason: text('late_reason'),
    submissionNo: integer('submission_no').notNull().default(0),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by'),
    lockDueAt: timestamp('lock_due_at', { withTimezone: true }),
    countersignedAt: timestamp('countersigned_at', { withTimezone: true }),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedHash: text('locked_hash'),
    workflowInstanceId: uuid('workflow_instance_id'),
    /** One number per trade, typed for a day the gate recorded nobody. */
    typedManpower: jsonb('typed_manpower')
      .$type<{ tradeCode: string; headcount: number }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Where the manpower of the last sending came from, and when it was taken. */
    manpowerSource: text('manpower_source'),
    manpowerCountedAt: timestamp('manpower_counted_at', { withTimezone: true }),
    /** The gate saw people whom the small-count rule leaves out of the published lines. */
    manpowerIncomplete: boolean('manpower_incomplete').notNull().default(false),
    ...stamps(),
  },
  (table) => [
    foreignKey({
      name: 'daily_site_reports_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'daily_site_reports_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'daily_site_reports_location_fk',
      columns: [table.tenantId, table.projectId, table.locationId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'daily_site_reports'),
    unique('daily_site_reports_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('daily_site_reports_day_uq').on(
      table.tenantId,
      table.projectId,
      table.reportDate,
      table.ownerOrgId,
      table.locationKey,
    ),
    index('daily_site_reports_lock_idx')
      .on(table.lockDueAt, table.id)
      .where(sql`${table.status} in ('submitted', 'countersigned')`),
    check('daily_site_reports_status_valid', inList(table.status, DSR_STATUSES)),
    check(
      'daily_site_reports_site_status_valid',
      sql`${table.siteStatus} is null or ${inList(table.siteStatus, DSR_SITE_STATUSES)}`,
    ),
    check(
      'daily_site_reports_stop_reason',
      sql`${table.siteStatus} is null or ${table.siteStatus} = 'working' or ${table.stopReason} is not null`,
    ),
    check('daily_site_reports_stop_reason_text', textWithin(table.stopReason)),
    check('daily_site_reports_summary_text', textWithin(table.summaryText)),
    check('daily_site_reports_late_text', textWithin(table.lateReason)),
    check(
      'daily_site_reports_late',
      sql`not ${table.lateEntry} or ${table.lateReason} is not null`,
    ),
    check('daily_site_reports_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check(
      'daily_site_reports_basis_valid',
      sql`${table.weatherBasis} is null or ${inList(table.weatherBasis, DSR_WEATHER_BASES)}`,
    ),
    check(
      'daily_site_reports_sent_has_weather',
      sql`${table.status} in ('draft', 'returned') or (${table.weatherBasis} is not null and ${table.siteStatus} is not null)`,
    ),
    check(
      'daily_site_reports_sent',
      sql`(${table.submissionNo} = 0) = (${table.status} = 'draft') and (${table.submissionNo} = 0) = (${table.submittedAt} is null)`,
    ),
    check(
      'daily_site_reports_locked',
      sql`(${table.status} = 'locked') = (${table.lockedAt} is not null) and (${table.lockedAt} is null) = (${table.lockedHash} is null)`,
    ),
    check(
      'daily_site_reports_manpower_source',
      sql`${table.manpowerSource} is null or ${inList(table.manpowerSource, DSR_MANPOWER_SOURCES)}`,
    ),
    check(
      'daily_site_reports_manpower_counted',
      sql`(${table.manpowerSource} is null) = (${table.manpowerCountedAt} is null)`,
    ),
    check('daily_site_reports_hash_format', sql`${table.lockedHash} ~ '^[0-9a-f]{64}$'`),
    tenantProjectScope(table.tenantId, table.projectId),
    // The worker's lock job lists what is due, and reads nothing else with this login.
    pgPolicy('dsr_due_for_lock', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} in ('submitted', 'countersigned') and ${table.lockDueAt} <= now()`,
    }),
    pgPolicy('daily_site_reports_writer_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
    // Who else may update, and which columns, is the trigger `daily_site_reports_guard`. A removed
    // company is here so that its report is still locked when its time is up, and for nothing else.
    pgPolicy('daily_site_reports_writer_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: boundPartyIs(`'active', 'suspended', 'removed'`),
      withCheck: boundPartyIs(`'active', 'suspended', 'removed'`),
    }),
  ],
).enableRLS();

/**
 * One section per reporting organisation. The compiler's is made with the report, and the compiler
 * opens one for another company. Who writes which is the trigger `dsr_sections_guard`.
 */
export const dsrSections = pgTable(
  'dsr_sections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    reportId: uuid('report_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    isCompilerSection: boolean('is_compiler_section').notNull().default(false),
    status: text('status').notNull().default('draft'),
    noActivity: boolean('no_activity').notNull().default(false),
    summaryText: text('summary_text'),
    lang: text('lang').notNull().default('en'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by'),
    notReportingReason: text('not_reporting_reason'),
    notReportingBy: uuid('not_reporting_by'),
    ...stamps(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_sections_not_reporting_by_fk',
      columns: [table.tenantId, table.notReportingBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'dsr_sections_report_fk',
      columns: [table.tenantId, table.projectId, table.reportId],
      foreignColumns: [dailySiteReports.tenantId, dailySiteReports.projectId, dailySiteReports.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dsr_sections_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'dsr_sections'),
    unique('dsr_sections_company_uq').on(table.tenantId, table.reportId, table.ownerOrgId),
    unique('dsr_sections_line_key_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    uniqueIndex('dsr_sections_compiler_uq')
      .on(table.tenantId, table.reportId)
      .where(sql`${table.isCompilerSection}`),
    check('dsr_sections_status_valid', inList(table.status, DSR_SECTION_STATUSES)),
    check('dsr_sections_summary_text', textWithin(table.summaryText)),
    check('dsr_sections_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check('dsr_sections_not_reporting_reason_text', textWithin(table.notReportingReason)),
    check(
      'dsr_sections_not_reporting',
      sql`(${table.status} = 'not_reporting') = (${table.notReportingReason} is not null) and (${table.status} = 'not_reporting') = (${table.notReportingBy} is not null)`,
    ),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_sections_writer_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: boundPartyIs(`'active'`),
    }),
    pgPolicy('dsr_sections_writer_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: boundPartyIs(`'active'`),
    }),
  ],
).enableRLS();

/** What was done: a location and an activity or a kind of work. Removed lines stay, marked. */
export const dsrWorkLines = pgTable(
  'dsr_work_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The offline replay id: the same one twice in a section is the same line. */
    clientId: uuid('client_id'),
    wbsNodeId: uuid('wbs_node_id'),
    workTypeText: text('work_type_text'),
    locationId: uuid('location_id').notNull(),
    disciplineCode: text('discipline_code'),
    description: text('description').notNull(),
    lang: text('lang').notNull().default('en'),
    quantityDone: numeric('quantity_done', { precision: 14, scale: 3, mode: 'number' }),
    uom: text('uom'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...stamps(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_work_lines_section_fk',
      columns: [table.tenantId, table.projectId, table.sectionId, table.ownerOrgId],
      foreignColumns: [
        dsrSections.tenantId,
        dsrSections.projectId,
        dsrSections.id,
        dsrSections.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dsr_work_lines_location_fk',
      columns: [table.tenantId, table.projectId, table.locationId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dsr_work_lines_activity_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    check(
      'dsr_work_lines_discipline_code',
      sql`${table.disciplineCode} is null or ${table.disciplineCode} ~ '^[A-Za-z0-9_-]{1,32}$'`,
    ),
    ...actorForeignKeys(table, 'dsr_work_lines'),
    uniqueIndex('dsr_work_lines_client_uq')
      .on(table.tenantId, table.sectionId, table.clientId)
      .where(sql`${table.clientId} is not null`),
    index('dsr_work_lines_section_idx').on(table.tenantId, table.sectionId, table.id),
    check(
      'dsr_work_lines_names_the_work',
      sql`${table.wbsNodeId} is not null or ${table.workTypeText} is not null`,
    ),
    check('dsr_work_lines_work_type_text', textWithin(table.workTypeText)),
    check('dsr_work_lines_description_text', textWithin(table.description)),
    check('dsr_work_lines_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check(
      'dsr_work_lines_quantity',
      sql`(${table.quantityDone} is null) = (${table.uom} is null) and coalesce(${table.quantityDone} >= 0, true) and coalesce(length(${table.uom}) between 1 and 20, true)`,
    ),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_work_lines_own_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
    pgPolicy('dsr_work_lines_own_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();

/** The machines a company had on site, by kind and state, with their hours. */
export const dsrEquipmentLines = pgTable(
  'dsr_equipment_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The offline replay id: the same one twice in a section is the same line. */
    clientId: uuid('client_id'),
    plantCategory: text('plant_category').notNull(),
    quantity: integer('quantity').notNull(),
    status: text('status').notNull(),
    hoursWorking: hoursColumn('hours_working'),
    hoursIdle: hoursColumn('hours_idle'),
    hoursBreakdown: hoursColumn('hours_breakdown'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...stamps(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_equipment_lines_section_fk',
      columns: [table.tenantId, table.projectId, table.sectionId, table.ownerOrgId],
      foreignColumns: [
        dsrSections.tenantId,
        dsrSections.projectId,
        dsrSections.id,
        dsrSections.ownerOrgId,
      ],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'dsr_equipment_lines'),
    uniqueIndex('dsr_equipment_lines_client_uq')
      .on(table.tenantId, table.sectionId, table.clientId)
      .where(sql`${table.clientId} is not null`),
    index('dsr_equipment_lines_section_idx').on(table.tenantId, table.sectionId, table.id),
    check('dsr_equipment_lines_category_valid', inList(table.plantCategory, PLANT_CATEGORIES)),
    check('dsr_equipment_lines_status_valid', inList(table.status, DSR_EQUIPMENT_STATUSES)),
    check(
      'dsr_equipment_lines_quantity',
      sql`${table.quantity} between 1 and ${sql.raw(String(MAX_DSR_EQUIPMENT_QUANTITY))}`,
    ),
    check(
      'dsr_equipment_lines_hours',
      sql`${table.hoursWorking} >= 0 and ${table.hoursIdle} >= 0 and ${table.hoursBreakdown} >= 0 and ${table.hoursWorking} + ${table.hoursIdle} + ${table.hoursBreakdown} <= 24 * ${table.quantity}`,
    ),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_equipment_lines_own_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
    pgPolicy('dsr_equipment_lines_own_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();

/** What held the work up that day: evidence with its hours, crews and cause, and no money. */
export const dsrHindrances = pgTable(
  'dsr_hindrances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The offline replay id: the same one twice in a section is the same hindrance. */
    clientId: uuid('client_id'),
    category: text('category').notNull(),
    description: text('description').notNull(),
    lang: text('lang').notNull(),
    startAt: timestamp('start_at', { withTimezone: true }).notNull(),
    endAt: timestamp('end_at', { withTimezone: true }),
    hoursLost: numeric('hours_lost', { precision: 4, scale: 1, mode: 'number' }),
    crewIdleCount: integer('crew_idle_count').notNull().default(0),
    causeClass: text('cause_class').notNull(),
    neutralCause: text('neutral_cause'),
    causeAuthorityKind: text('cause_authority_kind'),
    weatherEvent: text('weather_event'),
    locationId: uuid('location_id'),
    /** Codes the service found in the host's trade list. */
    tradeCodes: text('trade_codes')
      .array()
      .notNull()
      .default(sql`'{}'`),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...stamps(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_hindrances_section_fk',
      columns: [table.tenantId, table.projectId, table.sectionId, table.ownerOrgId],
      foreignColumns: [
        dsrSections.tenantId,
        dsrSections.projectId,
        dsrSections.id,
        dsrSections.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dsr_hindrances_location_fk',
      columns: [table.tenantId, table.projectId, table.locationId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'dsr_hindrances'),
    uniqueIndex('dsr_hindrances_client_uq')
      .on(table.tenantId, table.sectionId, table.clientId)
      .where(sql`${table.clientId} is not null`),
    index('dsr_hindrances_section_idx').on(table.tenantId, table.sectionId, table.id),
    check('dsr_hindrances_category_valid', inList(table.category, HINDRANCE_CATEGORIES)),
    check('dsr_hindrances_lang_valid', inList(table.lang, ['en', 'ar'])),
    check('dsr_hindrances_cause_valid', inList(table.causeClass, BLOCKER_CAUSE_CLASSES)),
    check('dsr_hindrances_neutral_valid', inList(table.neutralCause, HINDRANCE_NEUTRAL_CAUSES)),
    check('dsr_hindrances_authority_valid', inList(table.causeAuthorityKind, AUTHORITY_KINDS)),
    check('dsr_hindrances_event_valid', inList(table.weatherEvent, HINDRANCE_WEATHER_EVENTS)),
    check(
      'dsr_hindrances_times',
      sql`${table.endAt} is null or ${table.endAt} >= ${table.startAt}`,
    ),
    check(
      'dsr_hindrances_hours',
      sql`${table.hoursLost} is null or ${table.hoursLost} between 0 and 24`,
    ),
    check('dsr_hindrances_idle', sql`${table.crewIdleCount} >= 0`),
    check(
      'dsr_hindrances_neutral',
      sql`(${table.causeClass} = 'neutral') = (${table.neutralCause} is not null)`,
    ),
    check(
      'dsr_hindrances_authority',
      sql`(${table.causeClass} = 'authority') = (${table.causeAuthorityKind} is not null) and (${table.category} <> 'authority' or ${table.causeClass} = 'authority')`,
    ),
    // `is not distinct from`: an unnamed neutral cause must fail, and a null comparison would pass.
    check(
      'dsr_hindrances_weather',
      sql`${table.category} <> 'weather' or (${table.weatherEvent} is not null and ${table.hoursLost} is not null and ${table.neutralCause} is not null and ${table.neutralCause} = 'weather')`,
    ),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_hindrances_own_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
    pgPolicy('dsr_hindrances_own_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();

/** What a company noted that day. A safety note is a note: it raises no incident. */
export const dsrNotes = pgTable(
  'dsr_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The offline replay id: the same one twice in a section is the same note. */
    clientId: uuid('client_id'),
    kind: text('kind').notNull(),
    text: text('text').notNull(),
    lang: text('lang').notNull(),
    locationId: uuid('location_id'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...stamps(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_notes_section_fk',
      columns: [table.tenantId, table.projectId, table.sectionId, table.ownerOrgId],
      foreignColumns: [
        dsrSections.tenantId,
        dsrSections.projectId,
        dsrSections.id,
        dsrSections.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dsr_notes_location_fk',
      columns: [table.tenantId, table.projectId, table.locationId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'dsr_notes'),
    uniqueIndex('dsr_notes_client_uq')
      .on(table.tenantId, table.sectionId, table.clientId)
      .where(sql`${table.clientId} is not null`),
    index('dsr_notes_section_idx').on(table.tenantId, table.sectionId, table.id),
    check('dsr_notes_kind_valid', inList(table.kind, DSR_NOTE_KINDS)),
    check('dsr_notes_text_text', textWithin(table.text)),
    check('dsr_notes_lang_valid', inList(table.lang, ['en', 'ar'])),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_notes_own_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
    pgPolicy('dsr_notes_own_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();

/** Who visited that day, as a company and a number of people. Names are not here. */
export const dsrVisitors = pgTable(
  'dsr_visitors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The offline replay id: the same one twice in a section is the same visit. */
    clientId: uuid('client_id'),
    visitorOrganisation: text('visitor_organisation').notNull(),
    visitorOrgId: uuid('visitor_org_id'),
    partyClass: text('party_class').notNull(),
    headcount: integer('headcount').notNull(),
    purpose: text('purpose').notNull(),
    timeIn: timestamp('time_in', { withTimezone: true }).notNull(),
    timeOut: timestamp('time_out', { withTimezone: true }),
    lang: text('lang').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...stamps(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_visitors_section_fk',
      columns: [table.tenantId, table.projectId, table.sectionId, table.ownerOrgId],
      foreignColumns: [
        dsrSections.tenantId,
        dsrSections.projectId,
        dsrSections.id,
        dsrSections.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dsr_visitors_visitor_org_fk',
      columns: [table.tenantId, table.visitorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'dsr_visitors'),
    uniqueIndex('dsr_visitors_client_uq')
      .on(table.tenantId, table.sectionId, table.clientId)
      .where(sql`${table.clientId} is not null`),
    index('dsr_visitors_section_idx').on(table.tenantId, table.sectionId, table.id),
    check('dsr_visitors_party_class_valid', inList(table.partyClass, PARTY_CLASSES)),
    check(
      'dsr_visitors_headcount',
      sql`${table.headcount} between 1 and ${sql.raw(String(DSR_VISITOR_LIMITS.headcount))}`,
    ),
    check(
      'dsr_visitors_times',
      sql`${table.timeOut} is null or ${table.timeOut} >= ${table.timeIn}`,
    ),
    check('dsr_visitors_lang_valid', inList(table.lang, ['en', 'ar'])),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_visitors_own_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
    pgPolicy('dsr_visitors_own_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();

/** A blocker of the register met that day, with what the day cost. The register owns the blocker. */
export const dsrBlockerLinks = pgTable(
  'dsr_blocker_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The offline replay id: the same one twice in a section is the same link. */
    clientId: uuid('client_id'),
    /** No foreign key: the register is another module, asked through its port. */
    blockerId: uuid('blocker_id').notNull(),
    role: text('role').notNull(),
    hoursLost: numeric('hours_lost', { precision: 4, scale: 1, mode: 'number' }),
    crewIdleCount: integer('crew_idle_count'),
    note: text('note'),
    lang: text('lang').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...stamps(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_blocker_links_section_fk',
      columns: [table.tenantId, table.projectId, table.sectionId, table.ownerOrgId],
      foreignColumns: [
        dsrSections.tenantId,
        dsrSections.projectId,
        dsrSections.id,
        dsrSections.ownerOrgId,
      ],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'dsr_blocker_links'),
    uniqueIndex('dsr_blocker_links_client_uq')
      .on(table.tenantId, table.sectionId, table.clientId)
      .where(sql`${table.clientId} is not null`),
    uniqueIndex('dsr_blocker_links_once_uq')
      .on(table.tenantId, table.sectionId, table.blockerId, table.role)
      .where(sql`${table.deletedAt} is null`),
    index('dsr_blocker_links_section_idx').on(table.tenantId, table.sectionId, table.id),
    check('dsr_blocker_links_role_valid', inList(table.role, DSR_BLOCKER_ROLES)),
    check(
      'dsr_blocker_links_hours',
      sql`${table.hoursLost} is null or ${table.hoursLost} between 0 and 24`,
    ),
    check('dsr_blocker_links_idle', sql`${table.crewIdleCount} >= 0`),
    check('dsr_blocker_links_note_text', textWithin(table.note)),
    check('dsr_blocker_links_lang_valid', inList(table.lang, ['en', 'ar'])),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_blocker_links_own_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
    pgPolicy('dsr_blocker_links_own_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();

/** The weather of the report's day, one per report: a station's readings or what was typed. */
export const dsrWeatherSummaries = pgTable(
  'dsr_weather_summaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    reportId: uuid('report_id').notNull(),
    basis: text('basis').notNull(),
    minTempC: numeric('min_temp_c', { precision: 4, scale: 1, mode: 'number' }),
    maxTempC: numeric('max_temp_c', { precision: 4, scale: 1, mode: 'number' }),
    maxHumidityPct: numeric('max_humidity_pct', { precision: 4, scale: 1, mode: 'number' }),
    maxWindKmh: numeric('max_wind_kmh', { precision: 5, scale: 1, mode: 'number' }),
    rainMm: numeric('rain_mm', { precision: 6, scale: 1, mode: 'number' }),
    events: text('events')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    observationCount: integer('observation_count').notNull().default(0),
    stationId: text('station_id'),
    distanceToSiteM: integer('distance_to_site_m'),
    overrideReason: text('override_reason'),
    enteredBy: uuid('entered_by'),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_weather_summaries_report_fk',
      columns: [table.tenantId, table.projectId, table.reportId],
      foreignColumns: [dailySiteReports.tenantId, dailySiteReports.projectId, dailySiteReports.id],
    }).onDelete('restrict'),
    unique('dsr_weather_summaries_report_uq').on(table.tenantId, table.reportId),
    check('dsr_weather_summaries_basis_valid', inList(table.basis, DSR_WEATHER_BASES)),
    check(
      'dsr_weather_summaries_manual_reason',
      sql`${table.basis} <> 'manual' or ${table.overrideReason} is not null`,
    ),
    check('dsr_weather_summaries_reason_text', textWithin(table.overrideReason)),
    check(
      'dsr_weather_summaries_events_valid',
      sql`${table.events} <@ ARRAY[${sql.raw(WEATHER_EVENTS.map((event) => `'${event}'`).join(', '))}]::text[]`,
    ),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_weather_summaries_compiler_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: compilesReport(table.reportId),
    }),
    pgPolicy('dsr_weather_summaries_compiler_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: compilesReport(table.reportId),
    }),
  ],
).enableRLS();

/**
 * People on site by company and trade as the headcount port published them when the report was
 * sent: numbers only. A null company is the port's "other employers", a null trade "other trades".
 * Each sending writes its own set; earlier ones stay.
 */
export const dsrManpowerLines = pgTable(
  'dsr_manpower_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    reportId: uuid('report_id').notNull(),
    submissionNo: integer('submission_no').notNull(),
    organisationId: uuid('organisation_id'),
    tradeCode: text('trade_code'),
    headcount: integer('headcount').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'dsr_manpower_lines_report_fk',
      columns: [table.tenantId, table.projectId, table.reportId],
      foreignColumns: [dailySiteReports.tenantId, dailySiteReports.projectId, dailySiteReports.id],
    }).onDelete('restrict'),
    index('dsr_manpower_lines_report_idx').on(table.tenantId, table.reportId, table.submissionNo),
    check('dsr_manpower_lines_headcount', sql`${table.headcount} between 1 and 100000`),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_manpower_lines_compiler_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: compilesReport(table.reportId),
    }),
  ],
).enableRLS();

/**
 * A file that is evidence of the day: an attachment of a section, with the line it shows and when
 * the device says it was taken. The server's own time and hash are on the attachment.
 */
export const dsrEvidence = pgTable(
  'dsr_evidence',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    attachmentId: uuid('attachment_id').notNull(),
    workLineId: uuid('work_line_id'),
    capturedAtDevice: timestamp('captured_at_device', { withTimezone: true }),
    queuedOffline: boolean('queued_offline').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by'),
  },
  (table) => [
    foreignKey({
      name: 'dsr_evidence_section_fk',
      columns: [table.tenantId, table.projectId, table.sectionId, table.ownerOrgId],
      foreignColumns: [
        dsrSections.tenantId,
        dsrSections.projectId,
        dsrSections.id,
        dsrSections.ownerOrgId,
      ],
    }).onDelete('restrict'),
    unique('dsr_evidence_attachment_uq').on(table.tenantId, table.attachmentId),
    index('dsr_evidence_section_idx').on(table.tenantId, table.sectionId),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_evidence_own_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();

/**
 * A correction of a locked report, beside the values it corrects. Written once: the application may
 * only add one, and a trigger refuses a change or a removal by anyone.
 */
export const dsrAmendments = pgTable(
  'dsr_amendments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    reportId: uuid('report_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    number: integer('amendment_no').notNull(),
    reason: text('reason').notNull(),
    lang: text('lang').notNull().default('en'),
    changes: jsonb('field_changes').$type<DsrAmendmentChange[]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by'),
  },
  (table) => [
    foreignKey({
      name: 'dsr_amendments_report_fk',
      columns: [table.tenantId, table.projectId, table.reportId],
      foreignColumns: [dailySiteReports.tenantId, dailySiteReports.projectId, dailySiteReports.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dsr_amendments_section_fk',
      columns: [table.tenantId, table.projectId, table.sectionId, table.ownerOrgId],
      foreignColumns: [
        dsrSections.tenantId,
        dsrSections.projectId,
        dsrSections.id,
        dsrSections.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'dsr_amendments_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('dsr_amendments_number_uq').on(table.tenantId, table.reportId, table.number),
    check('dsr_amendments_reason_text', textWithin(table.reason)),
    check('dsr_amendments_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('dsr_amendments_own_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();

/**
 * A working day a company's report was found missing on, and whom that was told to: one row each, so
 * the hourly job tells it once. Ids and days only.
 */
export const dsrGaps = pgTable(
  'dsr_gaps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    reportDate: date('report_date').notNull(),
    audience: text('audience', { enum: DSR_GAP_AUDIENCES }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('dsr_gaps_once').on(
      table.tenantId,
      table.projectId,
      table.organisationId,
      table.reportDate,
      table.audience,
    ),
    check('dsr_gaps_audience_valid', inList(table.audience, DSR_GAP_AUDIENCES)),
    foreignKey({
      name: 'dsr_gaps_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'dsr_gaps_organisation_fk',
      columns: [table.tenantId, table.organisationId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    tenantProjectScope(table.tenantId, table.projectId),
  ],
).enableRLS();
