/**
 * The taking-over certificate (design section 2.6). Class WSH: every company on the project reads
 * it. One certificate is open at a time and one is certified, for the whole of the works; sections
 * add their scope to both indexes.
 */
import { TOC_ISSUER_KINDS, TOC_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { inList } from '../../../platform/database/schema/common.js';
import { grtPolicies } from '../../../platform/grants/grt-table.js';
import { companyKey, projectKey, scopeColumns, wshPolicies } from './schema.js';

export const TOC_RECORD_TYPE = 'toc';

export const toc = pgTable(
  'toc',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    ref: text('ref').notNull(),
    status: text('status').notNull(),
    /** These five are fixed at each request, from the appointments and the main contract. */
    issuerKind: text('issuer_kind'),
    issuerOrgId: uuid('issuer_org_id'),
    consultantOrgId: uuid('consultant_org_id'),
    roundNo: integer('round_no').notNull().default(0),
    requestedAt: timestamp('requested_at', { withTimezone: true }),
    requesterOrgId: uuid('requester_org_id').notNull(),
    completionDate: date('completion_date'),
    completionCorrectedAt: timestamp('completion_corrected_at', { withTimezone: true }),
    conditions: text('conditions'),
    certifiedBy: uuid('certified_by'),
    certifiedOrgId: uuid('certified_org_id'),
    certifiedAt: timestamp('certified_at', { withTimezone: true }),
    signatureEventId: uuid('signature_event_id'),
    /** The approval of the current request; null before the first one. */
    reviewInstanceId: uuid('review_instance_id'),
    reviewCycle: integer('review_cycle'),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    projectKey(table, 'toc_project_fk'),
    companyKey(table.tenantId, table.requesterOrgId, 'toc_requester_fk'),
    unique('toc_scope_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('toc_ref_uq').on(table.tenantId, table.projectId, table.ref),
    uniqueIndex('toc_one_open_uq')
      .on(table.tenantId, table.projectId)
      .where(sql`${table.status} not in ('certified', 'withdrawn')`),
    uniqueIndex('toc_one_certified_uq')
      .on(table.tenantId, table.projectId)
      .where(sql`${table.status} = 'certified'`),
    check('toc_status_valid', inList(table.status, TOC_STATUSES)),
    check('toc_issuer_kind_valid', inList(table.issuerKind, TOC_ISSUER_KINDS)),
    check(
      'toc_certified_whole',
      sql`${table.status} <> 'certified' or (${table.completionDate} is not null and ${table.certifiedAt} is not null and ${table.certifiedBy} is not null and ${table.certifiedOrgId} is not null)`,
    ),
    ...wshPolicies(table),
  ],
).enableRLS();

/** What stayed open when the consultant recommended (snapshot 1) and at certification (2). */
export const tocOutstandingItem = pgTable(
  'toc_outstanding_item',
  {
    ...scopeColumns(),
    tocId: uuid('toc_id').notNull(),
    roundNo: integer('round_no').notNull(),
    snapshotNo: integer('snapshot_no').notNull(),
    recordId: uuid('record_id').notNull(),
    recordRef: text('record_ref').notNull(),
    statusAtSnapshot: text('status_at_snapshot').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'toc_outstanding_item_pk',
      columns: [table.tenantId, table.tocId, table.roundNo, table.snapshotNo, table.recordId],
    }),
    foreignKey({
      name: 'toc_outstanding_item_toc_fk',
      columns: [table.tenantId, table.projectId, table.tocId],
      foreignColumns: [toc.tenantId, toc.projectId, toc.id],
    }).onDelete('restrict'),
    companyKey(table.tenantId, table.ownerOrgId, 'toc_outstanding_item_owner_fk'),
    check('toc_outstanding_item_snapshot_valid', sql`${table.snapshotNo} in (1, 2)`),
    ...wshPolicies(table),
  ],
).enableRLS();

/**
 * What a signature on a certificate hangs on (class GRT, record type `toc`). Signature evidence
 * exists only for granted records, and the certificate itself is read by the whole project, so the
 * companies that sign or take over hold this row: the requester, the consultant, the issuer and
 * the developer. Its id is the certificate's.
 */
export const tocSigningRecord = pgTable(
  'toc_signing_record',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
  },
  (table) => [
    foreignKey({
      name: 'toc_signing_record_toc_fk',
      columns: [table.tenantId, table.projectId, table.id],
      foreignColumns: [toc.tenantId, toc.projectId, toc.id],
    }).onDelete('restrict'),
    ...grtPolicies(table, TOC_RECORD_TYPE),
  ],
).enableRLS();
