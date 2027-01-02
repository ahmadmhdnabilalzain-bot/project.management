import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorColumns, inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { organisations } from '../../platform/database/schema/organisations.js';

/**
 * A company's own books (design `docs/design/company-accounts.md`, slice A2b). Class PRV with no
 * project line: only the company that owns the rows reads or writes them, not the client, the
 * consultant or the host (AC-2). The database never lets a chart account be removed, or its code,
 * type or control kind change: the migration grants no such right.
 */

const pmApp = pgRole('pm_app').existing();

/** The kinds `@pm/ledger` knows; a test holds the two lists together. */
export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;

export const CONTROL_KINDS = [
  'receivable',
  'payable',
  'bank',
  'output_tax',
  'input_tax',
  'retained_earnings',
] as const;

/** One row for each company whose books are open. */
export const companyBooks = pgTable(
  'company_books',
  {
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** `YYYY-MM`. Nothing is posted before it. */
    firstMonth: text('first_month').notNull(),
    /** The month the financial year starts in, 1 to 12. */
    yearStartMonth: smallint('year_start_month').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    openedBy: uuid('opened_by_user_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    primaryKey({ name: 'company_books_pkey', columns: [table.tenantId, table.ownerOrgId] }),
    foreignKey({
      name: 'company_books_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check(
      'company_books_first_month_format',
      sql`${table.firstMonth} ~ '^(19|20|21)[0-9]{2}-(0[1-9]|1[0-2])$'`,
    ),
    check('company_books_year_start_month', sql`${table.yearStartMonth} between 1 and 12`),
    check('company_books_row_version_positive', sql`${table.rowVersion} >= 1`),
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

/** The chart of accounts of one company. */
export const ledgerAccounts = pgTable(
  'ledger_account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar').notNull(),
    type: text('type').notNull(),
    control: text('control'),
    requiresProject: boolean('requires_project').notNull().default(false),
    /** Takes no new line. */
    closed: boolean('closed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('ledger_account_code_unique').on(table.tenantId, table.ownerOrgId, table.code),
    uniqueIndex('ledger_account_one_retained_earnings')
      .on(table.tenantId, table.ownerOrgId)
      .where(sql`${table.control} = 'retained_earnings'`),
    foreignKey({
      name: 'ledger_account_books_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [companyBooks.tenantId, companyBooks.ownerOrgId],
    }),
    check('ledger_account_type_valid', inList(table.type, ACCOUNT_TYPES)),
    check(
      'ledger_account_control_valid',
      sql`${table.control} is null or ${inList(table.control, CONTROL_KINDS)}`,
    ),
    // The same pairs as `@pm/ledger`: a receivable is an asset, a payable a liability, and so on.
    check(
      'ledger_account_control_type',
      sql`${table.control} is null or (${table.control}, ${table.type}) in (('receivable', 'asset'), ('payable', 'liability'), ('bank', 'asset'), ('output_tax', 'liability'), ('input_tax', 'asset'), ('retained_earnings', 'equity'))`,
    ),
    check(
      'ledger_account_text_length',
      sql`char_length(${table.code}) between 1 and 20 and char_length(${table.nameEn}) between 1 and 120 and char_length(${table.nameAr}) between 1 and 120`,
    ),
    check('ledger_account_row_version_positive', sql`${table.rowVersion} >= 1`),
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
