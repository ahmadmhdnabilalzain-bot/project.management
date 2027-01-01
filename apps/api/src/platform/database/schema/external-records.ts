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
  uuid,
} from 'drizzle-orm/pg-core';
import { actorColumns, inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { inspectionRequests } from './inspections.js';
import { organisations } from './organisations.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';

const KINDS = ['authority_certificate', 'lab_report', 'tpi_report', 'tpi_tag'] as const;
const OUTCOMES = ['passed', 'failed', 'conditional', 'not_applicable'] as const;

/**
 * Certificates and reports of outside bodies (design 04 §2.5), class WSH: everyone on the project
 * reads them. No column holds money.
 */
export const externalInspectionRecords = pgTable(
  'external_inspection_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    recordKind: text('record_kind').notNull(),
    issuerName: text('issuer_name').notNull(),
    referenceNo: text('reference_no'),
    issuedOn: date('issued_on').notNull(),
    outcome: text('outcome').notNull(),
    requestId: uuid('request_id'),
    wbsNodeId: uuid('wbs_node_id'),
    locationNodeId: uuid('location_node_id'),
    handoverPrerequisite: boolean('handover_prerequisite').notNull().default(false),
    /** The company of whoever recorded it; only it changes the record. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
  },
  (table) => [
    foreignKey({
      name: 'external_inspection_records_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'external_inspection_records_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'external_inspection_records_request_fk',
      columns: [table.tenantId, table.projectId, table.requestId],
      foreignColumns: [
        inspectionRequests.tenantId,
        inspectionRequests.projectId,
        inspectionRequests.id,
      ],
    }),
    foreignKey({
      name: 'external_inspection_records_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }),
    foreignKey({
      name: 'external_inspection_records_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    unique('external_inspection_records_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('external_inspection_records_list_idx').on(
      table.tenantId,
      table.projectId,
      table.createdAt,
      table.id,
    ),
    index('external_inspection_records_request_idx').on(table.tenantId, table.requestId),
    check('external_inspection_records_kind_valid', inList(table.recordKind, KINDS)),
    check('external_inspection_records_outcome_valid', inList(table.outcome, OUTCOMES)),
    check(
      'external_inspection_records_issuer_present',
      sql`length(btrim(${table.issuerName})) > 0`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
