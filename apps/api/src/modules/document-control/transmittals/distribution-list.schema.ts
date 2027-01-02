/**
 * Distribution lists (design 02 §2.8), class PRV: a company's own list of whom it sends what. It is
 * not content shared with anyone; the transmittal made from it is.
 */
import { DISTRIBUTION_DOCUMENT_TYPES, TRANSMITTAL_PURPOSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from '../../../platform/database/schema/common.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { prvOwnerPolicies } from '../../../platform/database/schema/prv-policies.js';
import { users } from '../../../platform/database/schema/users.js';

const scopeColumns = () => ({
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const distributionLists = pgTable(
  'distribution_lists',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    name: text('name').notNull(),
    /** What the list is for: empty means every kind, and every discipline. */
    docTypes: text('doc_types').array().notNull(),
    disciplines: text('disciplines').array().notNull(),
    purposeDefault: text('purpose_default').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: instant('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    updatedBy: uuid('updated_by').notNull(),
    /** A list no longer used stays: transmittals were made from it. */
    retiredAt: instant('retired_at'),
  },
  (table) => [
    foreignKey({
      name: 'distribution_lists_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'distribution_lists_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'distribution_lists_updated_by_fk',
      columns: [table.tenantId, table.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    unique('distribution_lists_scope_uq').on(table.tenantId, table.id),
    // A member is of its list's own company: the members name both.
    unique('distribution_lists_owner_uq').on(table.tenantId, table.ownerOrgId, table.id),
    check('distribution_lists_name_length', sql`char_length(${table.name}) between 1 and 120`),
    check(
      'distribution_lists_doc_types_valid',
      sql`${table.docTypes} <@ array[${sql.raw(
        DISTRIBUTION_DOCUMENT_TYPES.map((type) => `'${type}'`).join(', '),
      )}]::text[]`,
    ),
    check('distribution_lists_purpose_valid', inList(table.purposeDefault, TRANSMITTAL_PURPOSES)),
    ...prvOwnerPolicies(table),
  ],
).enableRLS();

export const distributionListMembers = pgTable(
  'distribution_list_members',
  {
    listId: uuid('list_id').notNull(),
    ...scopeColumns(),
    participantId: uuid('participant_id').notNull(),
    kind: text('kind').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'distribution_list_members_pk',
      columns: [table.tenantId, table.listId, table.participantId],
    }),
    foreignKey({
      name: 'distribution_list_members_list_fk',
      columns: [table.tenantId, table.ownerOrgId, table.listId],
      foreignColumns: [
        distributionLists.tenantId,
        distributionLists.ownerOrgId,
        distributionLists.id,
      ],
    }).onDelete('restrict'),
    check('distribution_list_members_kind_valid', sql`${table.kind} in ('to', 'cc')`),
    ...prvOwnerPolicies(table),
  ],
).enableRLS();
