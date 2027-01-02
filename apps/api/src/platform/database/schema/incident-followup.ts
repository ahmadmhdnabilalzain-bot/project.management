import {
  ACTION_STATUSES,
  ACTION_TYPES,
  CAUSE_CATEGORIES,
  CAUSE_KINDS,
  EFFECTIVENESS_RESULTS,
  FOLLOWUP_LIMITS,
  INVESTIGATION_LEVELS,
  INVESTIGATION_METHODS,
  INVESTIGATION_STATUSES,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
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
import { incidents } from './incidents.js';
import { organisations } from './organisations.js';
import { tenantProjectScope } from './permits.js';
import { users } from './users.js';

/**
 * The investigation of an incident and what is done about it (design
 * `docs/design/04-hse-incidents.md` §3.7 and §3.8). Class WSH: no name, no medical value and no
 * amount. Which company reads which column is the application's rule.
 */
const instant = (name: string) => timestamp(name, { withTimezone: true });

const textLength = (name: string, column: string) =>
  check(name, sql.raw(`char_length("${column}") between 1 and ${String(FOLLOWUP_LIMITS.text)}`));

export const incidentInvestigations = pgTable(
  'incident_investigations',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    incidentId: uuid('incident_id').notNull(),
    investigatorUserId: uuid('investigator_user_id').notNull(),
    investigatorOrgId: uuid('investigator_org_id').notNull(),
    level: text('level').notNull(),
    dueOn: date('due_on').notNull(),
    /** Everybody who wrote a cause, ever: the list of causes is replaced, this is not. */
    contributorIds: uuid('contributor_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    method: text('method'),
    status: text('status').notNull().default('in_progress'),
    submittedAt: instant('submitted_at'),
    submittedBy: uuid('submitted_by'),
    acceptedAt: instant('accepted_at'),
    acceptedBy: uuid('accepted_by'),
    returnedReason: text('returned_reason'),
    createdAt: instant('created_at').notNull(),
    updatedAt: instant('updated_at').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('incident_investigations_one_uq').on(table.tenantId, table.incidentId),
    unique('incident_investigations_project_uq').on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: 'incident_investigations_incident_fk',
      columns: [table.tenantId, table.projectId, table.incidentId],
      foreignColumns: [incidents.tenantId, incidents.projectId, incidents.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_investigations_investigator_fk',
      columns: [table.tenantId, table.investigatorUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'incident_investigations_company_fk',
      columns: [table.tenantId, table.investigatorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    check('incident_investigations_level_valid', inList(table.level, INVESTIGATION_LEVELS)),
    check('incident_investigations_method_valid', inList(table.method, INVESTIGATION_METHODS)),
    check('incident_investigations_status_valid', inList(table.status, INVESTIGATION_STATUSES)),
    check(
      'incident_investigations_accepted',
      sql`(${table.status} = 'accepted') = (${table.acceptedBy} is not null)`,
    ),
    tenantProjectScope(table),
  ],
);

export const incidentCauses = pgTable(
  'incident_causes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    investigationId: uuid('investigation_id').notNull(),
    kind: text('kind').notNull(),
    category: text('category').notNull(),
    statement: text('statement').notNull(),
    position: smallint('position').notNull(),
  },
  (table) => [
    unique('incident_causes_position_uq').on(table.tenantId, table.investigationId, table.position),
    foreignKey({
      name: 'incident_causes_investigation_fk',
      columns: [table.tenantId, table.projectId, table.investigationId],
      foreignColumns: [
        incidentInvestigations.tenantId,
        incidentInvestigations.projectId,
        incidentInvestigations.id,
      ],
    }).onDelete('restrict'),
    check('incident_causes_kind_valid', inList(table.kind, CAUSE_KINDS)),
    check('incident_causes_category_valid', inList(table.category, CAUSE_CATEGORIES)),
    textLength('incident_causes_statement_length', 'statement'),
    tenantProjectScope(table),
  ],
);

export const incidentActions = pgTable(
  'incident_actions',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    incidentId: uuid('incident_id').notNull(),
    seq: smallint('seq').notNull(),
    ref: text('ref').notNull(),
    type: text('type').notNull(),
    status: text('status').notNull().default('open'),
    description: text('description').notNull(),
    /** What a company that neither handles the incident nor owns the action reads. */
    sharedDescription: text('shared_description').notNull(),
    language: text('language').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    dueOn: date('due_on').notNull(),
    doneAt: instant('done_at'),
    doneBy: uuid('done_by'),
    doneNote: text('done_note'),
    verifiedAt: instant('verified_at'),
    verifiedBy: uuid('verified_by'),
    returnedReason: text('returned_reason'),
    effectivenessCheckOn: date('effectiveness_check_on'),
    effectivenessResult: text('effectiveness_result'),
    effectivenessBy: uuid('effectiveness_by'),
    createdBy: uuid('created_by').notNull(),
    createdAt: instant('created_at').notNull(),
    updatedAt: instant('updated_at').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('incident_actions_seq_uq').on(table.tenantId, table.incidentId, table.seq),
    index('incident_actions_owner_idx').on(table.tenantId, table.projectId, table.ownerOrgId),
    index('incident_actions_incident_idx').on(table.tenantId, table.projectId, table.incidentId),
    foreignKey({
      name: 'incident_actions_incident_fk',
      columns: [table.tenantId, table.projectId, table.incidentId],
      foreignColumns: [incidents.tenantId, incidents.projectId, incidents.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_actions_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_actions_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('incident_actions_type_valid', inList(table.type, ACTION_TYPES)),
    check('incident_actions_status_valid', inList(table.status, ACTION_STATUSES)),
    check('incident_actions_lang_valid', sql`${table.language} in ('en', 'ar')`),
    check(
      'incident_actions_effectiveness_valid',
      inList(table.effectivenessResult, EFFECTIVENESS_RESULTS),
    ),
    check('incident_actions_done', sql`(${table.status} = 'open') = (${table.doneBy} is null)`),
    check(
      'incident_actions_verified',
      sql`(${table.status} = 'verified') = (${table.verifiedBy} is not null)`,
    ),
    // Nobody verifies what they themselves did (design §4.4).
    check(
      'incident_actions_verifier_differs',
      sql`${table.verifiedBy} is null or ${table.verifiedBy} <> ${table.doneBy}`,
    ),
    textLength('incident_actions_description_length', 'description'),
    textLength('incident_actions_shared_length', 'shared_description'),
    tenantProjectScope(table),
  ],
);
