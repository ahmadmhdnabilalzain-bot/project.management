import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { contract } from '../../../modules/contracts/persistence/schema.js';
import {
  conContractParty,
  conMoneySideSave,
  tenantProjectScope,
} from '../../../modules/contracts/persistence/policies.js';
import { SERIES_CODE_REGEX } from './record-number-counter.js';
import { tenants } from './tenants.js';

const at = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

/**
 * The series every party of the contract takes numbers of: variations, claims for extra time and
 * deviations, which the consultants raise and read too. Every other series is the money side's
 * alone, so one that is added and not listed here stays closed.
 */
export const PARTY_CONTRACT_SERIES = ['VAR', 'EOT', 'DEV'] as const;

/**
 * One gap-free counter per contract and record series. The project-wide counter shows its gaps to
 * everyone on the project, so a number taken from it would tell one contractor about the records of
 * another. Written only by `NumberingService.allocateContractNumber`. Class CON: to anyone who is
 * not a party of the contract there is no row, and of a money series only the contracting two have
 * one.
 */
export const contractNumberCounter = pgTable(
  'contract_number_counter',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    series: text('series').notNull(),
    /** The value the next allocation returns. */
    nextValue: bigint('next_value', { mode: 'number' }).notNull(),
    rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
    createdAt: at('created_at'),
    updatedAt: at('updated_at'),
  },
  (table) => [
    primaryKey({
      name: 'contract_number_counter_pk',
      columns: [table.tenantId, table.contractId, table.series],
    }),
    foreignKey({
      name: 'contract_number_counter_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    check(
      'contract_number_counter_series_valid',
      sql`${table.series} ~ ${sql.raw(`'${SERIES_CODE_REGEX}'`)}`,
    ),
    check('contract_number_counter_next_value_positive', sql`${table.nextValue} >= 2`),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySideSave(
      table,
      sql`${table.series} in (${sql.raw(PARTY_CONTRACT_SERIES.map((code) => `'${code}'`).join(', '))})`,
    ),
  ],
).enableRLS();
