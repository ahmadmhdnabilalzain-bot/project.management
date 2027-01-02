import {
  INCIDENT_CLASSES,
  INCIDENT_LIMITS,
  INCIDENT_STATUSES,
  INJURY_CLASSES,
  OCCURRENCE_TYPES,
  POTENTIAL_SEVERITIES,
  REPORTED_KINDS,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from './common.js';
import { organisations } from './organisations.js';
import { participants } from './participants.js';
import { definerReads } from './hse-definer.js';
import { tenantProjectScope } from './permits.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';
import { users } from './users.js';

/**
 * An incident is the event, and each injured person an anonymous case (design
 * `docs/design/04-hse-incidents.md` §3.3 to §3.5). These tables are class WSH: they hold no name,
 * no medical value and no amount. Who the person is lives in the private tables.
 */
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const incidents = pgTable(
  'incidents',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    status: text('status').notNull().default('reported'),
    class: text('class'),
    reportedKind: text('reported_kind').notNull(),
    occurrenceType: text('occurrence_type'),
    potentialSeverity: text('potential_severity'),
    occurredAt: instant('occurred_at').notNull(),
    discoveredAt: instant('discovered_at'),
    reportedAt: instant('reported_at').notNull(),
    reportedBy: uuid('reported_by').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** A crew or work-group label, never a person's name. */
    reportedOnBehalfOf: text('reported_on_behalf_of'),
    locationNodeId: uuid('location_node_id').notNull(),
    wbsNodeId: uuid('wbs_node_id'),
    summary: text('summary').notNull(),
    /** What other companies read in place of `summary`. */
    sharedSummary: text('shared_summary').notNull(),
    summaryLanguage: text('summary_language').notNull(),
    /** Where the site is, as stated at classification: it picks the authorities. */
    siteEmirate: text('site_emirate'),
    siteAuthorityArea: text('site_authority_area'),
    workStopped: boolean('work_stopped').notNull().default(false),
    personsInjured: smallint('persons_injured').notNull().default(0),
    lostDaysTotal: integer('lost_days_total').notNull().default(0),
    /** A bare flag: never an amount or an id of a cost row. */
    hasCost: boolean('has_cost').notNull().default(false),
    /**
     * The cost entries not withdrawn, which `has_cost` follows. Only the database writes both: a
     * writer of a cost sees the entries of its own contracts, never whether others remain.
     */
    liveCosts: integer('live_costs').notNull().default(0),
    retainUntil: date('retain_until'),
    workflowInstanceId: uuid('workflow_instance_id'),
    closedAt: instant('closed_at'),
    closedBy: uuid('closed_by'),
    workResumedAt: instant('work_resumed_at'),
    workResumedBy: uuid('work_resumed_by'),
    workResumedNote: text('work_resumed_note'),
    voidReason: text('void_reason'),
    updatedBy: uuid('updated_by'),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('incidents_project_uq').on(table.tenantId, table.projectId, table.id),
    unique('incidents_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('incidents_status_idx').on(table.tenantId, table.projectId, table.status),
    index('incidents_class_idx').on(table.tenantId, table.projectId, table.class, table.occurredAt),
    index('incidents_location_idx').on(table.tenantId, table.projectId, table.locationNodeId),
    index('incidents_wbs_idx').on(table.tenantId, table.projectId, table.wbsNodeId),
    index('incidents_owner_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.status,
    ),
    index('incidents_reported_by_idx').on(table.tenantId, table.reportedBy),
    foreignKey({
      name: 'incidents_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incidents_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incidents_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incidents_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incidents_reported_by_fk',
      columns: [table.tenantId, table.reportedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('incidents_cost_mark_counted', sql`${table.hasCost} = (${table.liveCosts} > 0)`),
    check('incidents_status_valid', inList(table.status, INCIDENT_STATUSES)),
    check('incidents_class_valid', inList(table.class, INCIDENT_CLASSES)),
    check('incidents_reported_kind_valid', inList(table.reportedKind, REPORTED_KINDS)),
    check('incidents_occurrence_type_valid', inList(table.occurrenceType, OCCURRENCE_TYPES)),
    check('incidents_severity_valid', inList(table.potentialSeverity, POTENTIAL_SEVERITIES)),
    check('incidents_lang_valid', sql`${table.summaryLanguage} in ('en', 'ar')`),
    check(
      'incidents_summary_length',
      sql.raw(`char_length("summary") between 1 and ${String(INCIDENT_LIMITS.summary)}`),
    ),
    check(
      'incidents_shared_summary_length',
      sql.raw(`char_length("shared_summary") between 1 and ${String(INCIDENT_LIMITS.summary)}`),
    ),
    check(
      'incidents_closed_is_classified',
      sql`${table.status} <> 'closed' or ${table.class} is not null`,
    ),
    check(
      'incidents_void_has_reason',
      sql`${table.status} <> 'void' or length(btrim(coalesce(${table.voidReason}, ''))) > 0`,
    ),
    check('incidents_not_in_the_future', sql`${table.occurredAt} <= ${table.reportedAt}`),
    tenantProjectScope(table),
    definerReads(table),
  ],
);

export const incidentCases = pgTable(
  'incident_cases',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    incidentId: uuid('incident_id').notNull(),
    caseNo: smallint('case_no').notNull(),
    injuryClass: text('injury_class'),
    employerParticipantId: uuid('employer_participant_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
    tradeId: uuid('trade_id'),
    lostDays: smallint('lost_days').notNull().default(0),
    restrictedDays: smallint('restricted_days').notNull().default(0),
    returnedToWorkOn: date('returned_to_work_on'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('incident_cases_project_uq').on(table.tenantId, table.projectId, table.id),
    unique('incident_cases_number_uq').on(table.tenantId, table.incidentId, table.caseNo),
    index('incident_cases_incident_idx').on(table.tenantId, table.projectId, table.incidentId),
    index('incident_cases_employer_idx').on(table.tenantId, table.projectId, table.employerOrgId),
    index('incident_cases_participant_idx').on(
      table.tenantId,
      table.projectId,
      table.employerParticipantId,
    ),
    foreignKey({
      name: 'incident_cases_incident_fk',
      columns: [table.tenantId, table.projectId, table.incidentId],
      foreignColumns: [incidents.tenantId, incidents.projectId, incidents.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_cases_participant_fk',
      columns: [table.tenantId, table.projectId, table.employerParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_cases_employer_fk',
      columns: [table.tenantId, table.employerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    check('incident_cases_class_valid', inList(table.injuryClass, INJURY_CLASSES)),
    check('incident_cases_days', sql`${table.lostDays} >= 0 and ${table.restrictedDays} >= 0`),
    tenantProjectScope(table),
    definerReads(table),
  ],
);

/** Append only: every class an event or a case has had, and why it changed. */
export const incidentClassHistory = pgTable(
  'incident_class_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    incidentId: uuid('incident_id').notNull(),
    /** Null for the class of the event itself. */
    caseId: uuid('case_id'),
    classBefore: text('class_before'),
    classAfter: text('class_after').notNull(),
    reason: text('reason'),
    /** On the row of the event: the facts it was classified on. Null on the row of a case. */
    siteEmirate: text('site_emirate'),
    siteAuthorityArea: text('site_authority_area'),
    occurrenceType: text('occurrence_type'),
    lostDaysTotal: integer('lost_days_total'),
    byUserId: uuid('by_user_id').notNull(),
    at: instant('at').notNull(),
  },
  (table) => [
    index('incident_class_history_idx').on(table.tenantId, table.projectId, table.incidentId),
    foreignKey({
      name: 'incident_class_history_incident_fk',
      columns: [table.tenantId, table.projectId, table.incidentId],
      foreignColumns: [incidents.tenantId, incidents.projectId, incidents.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_class_history_case_fk',
      columns: [table.tenantId, table.projectId, table.caseId],
      foreignColumns: [incidentCases.tenantId, incidentCases.projectId, incidentCases.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_class_history_by_fk',
      columns: [table.tenantId, table.byUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('incident_class_history_after_valid', inList(table.classAfter, INCIDENT_CLASSES)),
    check(
      'incident_class_history_change_has_reason',
      sql`${table.classBefore} is null or length(btrim(coalesce(${table.reason}, ''))) > 0`,
    ),
    tenantProjectScope(table),
  ],
);
