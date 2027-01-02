/**
 * The bill of quantities (`docs/design/bill-of-quantities.md` sections 2 and 3). Quantities and
 * prices never share a table.
 *
 * `boq_bill` is GRT and its revisions, sections and items are parts of it: they hold no amount and
 * no column that could. `boq_item_price` is PRV, owned by the company that owns the bill: no other
 * company reads it, whatever its grant.
 */
import { BOQ_ITEM_KINDS, BOQ_REVISION_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  type AnyPgColumn,
  bigint,
  check,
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
import { contract } from '../../contracts/persistence/schema.js';
import { grtChildPolicies, grtPolicies } from '../../../platform/grants/grt-table.js';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';

export const BOQ_RECORD_TYPE = 'boq_bill';

export const boqBill = pgTable(
  'boq_bill',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The WSH contract header, which holds no amount. */
    contractId: uuid('contract_id'),
    title: text('title').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('boq_bill_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('boq_bill_owner_uq').on(table.tenantId, table.projectId, table.id, table.ownerOrgId),
    unique('boq_bill_contract_uq').on(table.tenantId, table.projectId, table.id, table.contractId),
    index('boq_bill_list_idx').on(table.tenantId, table.projectId, table.createdAt),
    foreignKey({
      name: 'boq_bill_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'boq_bill_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'boq_bill_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    check('boq_bill_title_length', sql`length(${table.title}) between 1 and 200`),
    ...grtPolicies(table, BOQ_RECORD_TYPE),
  ],
).enableRLS();

/**
 * A draft is its owner's alone, though a reviewer's grant covers the whole bill. The trigger
 * `boq_revision_moves` keeps the column: the owner while the revision is a draft, else nothing.
 */
const draftIsOwnersOnly = pgPolicy('boq_draft_private', {
  as: 'restrictive',
  for: 'select',
  to: 'pm_app',
  using: sql`coalesce(private_to_org_id, ${currentPartyOrgId}) = ${currentPartyOrgId}`,
});

/** A part of a revision is read only by who reads the revision. */
const withItsRevision = (name: 'boq_section' | 'boq_item') =>
  pgPolicy('boq_with_revision', {
    as: 'restrictive',
    for: 'select',
    to: 'pm_app',
    using: sql.raw(
      `exists (select 1 from boq_revision r where r.tenant_id = ${name}.tenant_id and r.id = ${name}.revision_id)`,
    ),
  });

const billPart = {
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  billId: uuid('bill_id').notNull(),
};

const ofBill = (
  name: string,
  table: { tenantId: AnyPgColumn; projectId: AnyPgColumn; billId: AnyPgColumn },
) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId, table.billId],
    foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id],
  }).onDelete('restrict');

export const boqRevision = pgTable(
  'boq_revision',
  {
    ...billPart,
    revisionNo: integer('revision_no').notNull(),
    status: text('status').notNull().default('draft'),
    privateToOrgId: uuid('private_to_org_id'),
    workflowInstanceId: uuid('workflow_instance_id'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('boq_revision_no_uq').on(table.tenantId, table.billId, table.revisionNo),
    unique('boq_revision_scope_uq').on(table.tenantId, table.projectId, table.billId, table.id),
    uniqueIndex('boq_revision_one_draft_uq')
      .on(table.tenantId, table.billId)
      .where(sql`${table.status} = 'draft'`),
    ofBill('boq_revision_bill_fk', table),
    check('boq_revision_no_positive', sql`${table.revisionNo} >= 1`),
    check('boq_revision_status_valid', inList(table.status, BOQ_REVISION_STATUSES)),
    draftIsOwnersOnly,
    ...grtChildPolicies({ ...table, parentId: table.billId }, BOQ_RECORD_TYPE),
  ],
).enableRLS();

const revisionPart = { ...billPart, revisionId: uuid('revision_id').notNull() };

const ofRevision = (
  name: string,
  table: {
    tenantId: AnyPgColumn;
    projectId: AnyPgColumn;
    billId: AnyPgColumn;
    revisionId: AnyPgColumn;
  },
) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId, table.billId, table.revisionId],
    foreignColumns: [
      boqRevision.tenantId,
      boqRevision.projectId,
      boqRevision.billId,
      boqRevision.id,
    ],
  }).onDelete('restrict');

export const boqSection = pgTable(
  'boq_section',
  {
    ...revisionPart,
    parentId: uuid('parent_id'),
    sortNo: integer('sort_no').notNull(),
    code: text('code').notNull(),
    title: text('title').notNull(),
  },
  (table) => [
    unique('boq_section_sort_uq').on(table.tenantId, table.revisionId, table.sortNo),
    unique('boq_section_scope_uq').on(table.tenantId, table.revisionId, table.id),
    ofRevision('boq_section_revision_fk', table),
    ofBill('boq_section_bill_fk', table),
    foreignKey({
      name: 'boq_section_parent_fk',
      columns: [table.tenantId, table.revisionId, table.parentId],
      foreignColumns: [table.tenantId, table.revisionId, table.id],
    }),
    check(
      'boq_section_text_length',
      sql`length(${table.code}) <= 40 and length(${table.title}) <= 2000`,
    ),
    withItsRevision('boq_section'),
    ...grtChildPolicies({ ...table, parentId: table.billId }, BOQ_RECORD_TYPE),
  ],
).enableRLS();

export const boqItem = pgTable(
  'boq_item',
  {
    ...revisionPart,
    sectionId: uuid('section_id'),
    sortNo: integer('sort_no').notNull(),
    itemNo: text('item_no').notNull(),
    descriptionEn: text('description_en').notNull().default(''),
    descriptionAr: text('description_ar').notNull().default(''),
    unit: text('unit').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
    kind: text('kind').notNull(),
    /** The same item across revisions. */
    lineageId: uuid('lineage_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('boq_item_revision_uq').on(
      table.tenantId,
      table.projectId,
      table.billId,
      table.revisionId,
      table.id,
    ),
    unique('boq_item_no_uq').on(table.tenantId, table.revisionId, table.itemNo),
    unique('boq_item_sort_uq').on(table.tenantId, table.revisionId, table.sortNo),
    unique('boq_item_scope_uq').on(table.tenantId, table.projectId, table.billId, table.id),
    ofRevision('boq_item_revision_fk', table),
    ofBill('boq_item_bill_fk', table),
    foreignKey({
      name: 'boq_item_section_fk',
      columns: [table.tenantId, table.revisionId, table.sectionId],
      foreignColumns: [boqSection.tenantId, boqSection.revisionId, boqSection.id],
    }),
    check('boq_item_kind_valid', inList(table.kind, BOQ_ITEM_KINDS)),
    check('boq_item_quantity_not_negative', sql`${table.quantity} >= 0`),
    check('boq_item_sum_is_one', sql`${table.kind} = 'measured' or ${table.quantity} = 1`),
    check(
      'boq_item_text_length',
      sql`length(${table.itemNo}) between 1 and 40 and length(${table.unit}) between 1 and 20 and length(${table.descriptionEn}) <= 2000 and length(${table.descriptionAr}) <= 2000`,
    ),
    check('boq_item_described', sql`${table.descriptionEn} <> '' or ${table.descriptionAr} <> ''`),
    withItsRevision('boq_item'),
    ...grtChildPolicies({ ...table, parentId: table.billId }, BOQ_RECORD_TYPE),
  ],
).enableRLS();

const scope = sql`tenant_id = ${currentTenantId} and project_id = ${currentProjectId}`;
const own = sql`owner_org_id = ${currentPartyOrgId}`;

/**
 * The working price of an item. Its owner is tied to the bill's by the foreign key, so a company
 * can price only a bill of its own. One column for each kind of item, never both.
 */
export const boqItemPrice = pgTable(
  'boq_item_price',
  {
    itemId: uuid('item_id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    billId: uuid('bill_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    currency: text('currency').notNull(),
    rateMinor: bigint('rate_minor', { mode: 'bigint' }),
    lumpSumMinor: bigint('lump_sum_minor', { mode: 'bigint' }),
    /** Set by "use this rate"; a typed or loaded price clears it. */
    fromBuildUp: boolean('from_build_up').notNull().default(false),
    rowVersion: integer('row_version').notNull().default(1),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('boq_item_price_bill_idx').on(table.tenantId, table.projectId, table.billId),
    foreignKey({
      name: 'boq_item_price_item_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.itemId],
      foreignColumns: [boqItem.tenantId, boqItem.projectId, boqItem.billId, boqItem.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'boq_item_price_owner_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.ownerOrgId],
      foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id, boqBill.ownerOrgId],
    }).onDelete('restrict'),
    check(
      'boq_item_price_one_column',
      sql`num_nonnulls(${table.rateMinor}, ${table.lumpSumMinor}) = 1`,
    ),
    check(
      'boq_item_price_range',
      sql`coalesce(${table.rateMinor}, ${table.lumpSumMinor}) between 0 and 9000000000000000`,
    ),
    check('boq_item_price_currency', sql`${table.currency} = 'AED'`),
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: own,
      withCheck: own,
    }),
  ],
).enableRLS();
