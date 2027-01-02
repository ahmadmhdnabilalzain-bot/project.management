import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';

/** Whose paper a warning is about: a person's, or the company's own. */
export const DOCUMENT_KINDS = ['person', 'company'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
/**
 * What a row records: a warning about a document, or `keeper`, the request to appoint someone,
 * where `document_id` is the company and `due_on` the first day of the month it was made in.
 */
export const NOTICE_KINDS = [...DOCUMENT_KINDS, 'keeper'] as const;

const pmApp = pgRole('pm_app').existing();

/**
 * The warnings already sent: one for each document, expiry date and step, so a run that comes
 * twice sends nothing again. Class PRV like the document. `due_on` is an expiry date, which only
 * the holder may know. Rows are added and read, never changed.
 */
export const expiryNotices = pgTable(
  'expiry_notice',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    documentKind: text('document_kind').notNull(),
    /** A `person_document`, a `company_document` or the company, by `document_kind`. */
    documentId: uuid('document_id').notNull(),
    dueOn: date('due_on').notNull(),
    step: integer('step').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('expiry_notice_once').on(
      table.tenantId,
      table.ownerOrgId,
      table.documentKind,
      table.documentId,
      table.dueOn,
      table.step,
    ),
    foreignKey({
      name: 'expiry_notice_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check('expiry_notice_kind_valid', inList(table.documentKind, NOTICE_KINDS)),
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: pmApp,
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
  ],
).enableRLS();
