import {
  NCR_COST_STATES,
  NCR_DISPOSITIONS,
  NCR_NO_CONTRACT_BASES,
  NCR_ROOT_CAUSES,
  NCR_SEVERITIES,
  NCR_SOURCES,
  NCR_STATUSES,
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
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { inspectionRequests } from './inspections.js';
import { organisations } from './organisations.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';
import { users } from './users.js';

/**
 * Non-conformance reports (design `docs/design/04-quality.md` §2.6). Class WSH: the database holds
 * tenant and project, and the module narrows by company. No column holds money or the id of a
 * contract record (R7): the cost is a separate CON table.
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

export const ncrs = pgTable(
  'ncrs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    status: text('status').notNull().default('draft'),
    sourceKind: text('source_kind').notNull(),
    sourceRequestId: uuid('source_request_id'),
    disciplineCode: text('discipline_code').notNull(),
    category: text('category').notNull(),
    severity: text('severity').notNull(),
    description: text('description').notNull(),
    lang: text('lang').notNull(),
    wbsNodeId: uuid('wbs_node_id'),
    locationNodeId: uuid('location_node_id').notNull(),
    causesDelay: boolean('causes_delay').notNull().default(false),
    delayDaysEstimate: smallint('delay_days_estimate'),
    affectedWbsNodeId: uuid('affected_wbs_node_id'),
    affectedLocationNodeId: uuid('affected_location_node_id'),
    responsibleOrgId: uuid('responsible_org_id').notNull(),
    /** Who answers: the responsible company, or the contractor acting for one without a login. */
    respondingOrgId: uuid('responding_org_id'),
    issuerOrgId: uuid('issuer_org_id').notNull(),
    /** The consultant that issues, accepts the action and closes: it also reads a draft. */
    reviewerOrgId: uuid('reviewer_org_id').notNull(),
    raisedBy: uuid('raised_by').notNull(),
    disposition: text('disposition'),
    dueAt: instant('due_at'),
    workflowInstanceId: uuid('workflow_instance_id'),
    issuedAt: instant('issued_at'),
    voidReason: text('void_reason'),
    rectifiedAt: instant('rectified_at'),
    rectificationNote: text('rectification_note'),
    reinspectionRequestId: uuid('reinspection_request_id'),
    closedBy: uuid('closed_by'),
    closedAt: instant('closed_at'),
    effectivenessCheckedBy: uuid('effectiveness_checked_by'),
    effectivenessCheckedAt: instant('effectiveness_checked_at'),
    effectivenessNote: text('effectiveness_note'),
    costState: text('cost_state').notNull().default('not_assessed'),
    hasCost: boolean('has_cost').notNull().default(false),
    noContractBasis: text('no_contract_basis'),
    noContractReason: text('no_contract_reason'),
    costDecidedBy: uuid('cost_decided_by'),
    costDecidedAt: instant('cost_decided_at'),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by').notNull(),
    createdAt: instant('created_at').notNull().defaultNow(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('ncrs_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('ncrs_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('ncrs_list_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    index('ncrs_status_idx').on(table.tenantId, table.projectId, table.status, table.severity),
    index('ncrs_responding_idx').on(
      table.tenantId,
      table.projectId,
      table.respondingOrgId,
      table.status,
    ),
    index('ncrs_source_idx').on(table.tenantId, table.projectId, table.sourceRequestId),
    index('ncrs_reinspection_idx').on(table.tenantId, table.projectId, table.reinspectionRequestId),
    index('ncrs_location_idx').on(table.tenantId, table.projectId, table.locationNodeId),
    foreignKey({
      name: 'ncrs_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    ...(
      [
        ['ncrs_responsible_fk', table.responsibleOrgId],
        ['ncrs_responding_fk', table.respondingOrgId],
        ['ncrs_issuer_fk', table.issuerOrgId],
        ['ncrs_reviewer_fk', table.reviewerOrgId],
      ] as const
    ).map(([name, column]) =>
      foreignKey({
        name,
        columns: [table.tenantId, column],
        foreignColumns: [organisations.tenantId, organisations.id],
      }).onDelete('restrict'),
    ),
    ...(
      [
        ['ncrs_location_fk', table.locationNodeId],
        ['ncrs_affected_location_fk', table.affectedLocationNodeId],
      ] as const
    ).map(([name, column]) =>
      foreignKey({
        name,
        columns: [table.tenantId, table.projectId, column],
        foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
      }).onDelete('restrict'),
    ),
    ...(
      [
        ['ncrs_wbs_fk', table.wbsNodeId],
        ['ncrs_affected_wbs_fk', table.affectedWbsNodeId],
      ] as const
    ).map(([name, column]) =>
      foreignKey({
        name,
        columns: [table.tenantId, table.projectId, column],
        foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
      }).onDelete('restrict'),
    ),
    ...(
      [
        ['ncrs_source_request_fk', table.sourceRequestId],
        ['ncrs_reinspection_request_fk', table.reinspectionRequestId],
      ] as const
    ).map(([name, column]) =>
      foreignKey({
        name,
        columns: [table.tenantId, table.projectId, column],
        foreignColumns: [
          inspectionRequests.tenantId,
          inspectionRequests.projectId,
          inspectionRequests.id,
        ],
      }).onDelete('restrict'),
    ),
    ...(
      [
        ['ncrs_raiser_fk', table.raisedBy],
        ['ncrs_closer_fk', table.closedBy],
        ['ncrs_effectiveness_fk', table.effectivenessCheckedBy],
        ['ncrs_cost_decider_fk', table.costDecidedBy],
      ] as const
    ).map(([name, column]) =>
      foreignKey({
        name,
        columns: [table.tenantId, column],
        foreignColumns: [users.tenantId, users.id],
      }),
    ),
    ...actorForeignKeys(table, 'ncrs'),
    check('ncrs_status_valid', inList(table.status, NCR_STATUSES)),
    check('ncrs_source_valid', inList(table.sourceKind, NCR_SOURCES)),
    check('ncrs_severity_valid', inList(table.severity, NCR_SEVERITIES)),
    check('ncrs_lang_valid', inList(table.lang, ['en', 'ar'])),
    check('ncrs_disposition_valid', inList(table.disposition, NCR_DISPOSITIONS)),
    check('ncrs_cost_state_valid', inList(table.costState, NCR_COST_STATES)),
    check('ncrs_description_present', sql`length(btrim(${table.description})) > 0`),
    check('ncrs_delay_days_positive', sql`${table.delayDaysEstimate} >= 0`),
    check(
      'ncrs_delay_named',
      sql`not ${table.causesDelay} or (${table.affectedWbsNodeId} is not null and ${table.affectedLocationNodeId} is not null)`,
    ),
    // What issue sets is there once the report has left its writer.
    check(
      'ncrs_issued_complete',
      sql`${table.status} = 'draft' or (${table.issuedAt} is not null and ${table.respondingOrgId} is not null and ${table.dueAt} is not null and ${table.costState} <> 'not_assessed')`,
    ),
    // A close is impossible while a cost decision is outstanding (R-17), also for a direct write.
    check(
      'ncrs_closed_decided',
      sql`${table.status} not in ('closed', 'effectiveness_checked') or ${table.costState} in ('none', 'decided')`,
    ),
    check(
      'ncrs_closer_not_raiser',
      sql`${table.closedBy} is null or ${table.closedBy} <> ${table.raisedBy}`,
    ),
    check('ncrs_has_cost_decided', sql`not ${table.hasCost} or ${table.costState} = 'decided'`),
    check('ncrs_basis_valid', inList(table.noContractBasis, NCR_NO_CONTRACT_BASES)),
    check(
      'ncrs_basis_decided',
      sql`${table.noContractBasis} is null or (${table.costState} = 'decided' and not ${table.hasCost})`,
    ),
    check(
      'ncrs_basis_reason',
      sql`(${table.noContractBasis} is null) = (${table.noContractReason} is null)`,
    ),
    check(
      'ncrs_decided_by_present',
      sql`${table.costState} <> 'decided' or ${table.costDecidedBy} is not null`,
    ),
    check(
      'ncrs_decided_pair',
      sql`(${table.costDecidedBy} is null) = (${table.costDecidedAt} is null)`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();

/** One round of root cause with its corrective and preventive action; round n is workflow cycle n. */
export const ncrResponses = pgTable(
  'ncr_responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ncrId: uuid('ncr_id').notNull(),
    cycleNo: integer('cycle_no').notNull(),
    capaRef: text('capa_ref').notNull(),
    rootCauseCategory: text('root_cause_category').notNull(),
    rootCauseNarrative: text('root_cause_narrative').notNull(),
    proposedDisposition: text('proposed_disposition').notNull(),
    correctiveAction: text('corrective_action').notNull(),
    preventiveAction: text('preventive_action').notNull(),
    actionDueOn: date('action_due_on').notNull(),
    lang: text('lang').notNull(),
    submittedBy: uuid('submitted_by').notNull(),
    submittedOrgId: uuid('submitted_org_id').notNull(),
    submittedAt: instant('submitted_at').notNull(),
    decision: text('decision'),
    decidedBy: uuid('decided_by'),
    decidedAt: instant('decided_at'),
    decisionComment: text('decision_comment'),
  },
  (table) => [
    unique('ncr_responses_cycle_uq').on(
      table.tenantId,
      table.projectId,
      table.ncrId,
      table.cycleNo,
    ),
    unique('ncr_responses_capa_ref_uq').on(table.tenantId, table.projectId, table.capaRef),
    foreignKey({
      name: 'ncr_responses_ncr_fk',
      columns: [table.tenantId, table.projectId, table.ncrId],
      foreignColumns: [ncrs.tenantId, ncrs.projectId, ncrs.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ncr_responses_org_fk',
      columns: [table.tenantId, table.submittedOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ncr_responses_submitter_fk',
      columns: [table.tenantId, table.submittedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ncr_responses_decider_fk',
      columns: [table.tenantId, table.decidedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('ncr_responses_category_valid', inList(table.rootCauseCategory, NCR_ROOT_CAUSES)),
    check('ncr_responses_disposition_valid', inList(table.proposedDisposition, NCR_DISPOSITIONS)),
    check('ncr_responses_lang_valid', inList(table.lang, ['en', 'ar'])),
    check('ncr_responses_decision_valid', inList(table.decision, ['accepted', 'rejected'])),
    // R-16: a narrative of at least one sentence.
    check('ncr_responses_narrative_present', sql`length(btrim(${table.rootCauseNarrative})) >= 10`),
    check(
      'ncr_responses_not_own_work',
      sql`${table.decidedBy} is null or ${table.decidedBy} <> ${table.submittedBy}`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();
