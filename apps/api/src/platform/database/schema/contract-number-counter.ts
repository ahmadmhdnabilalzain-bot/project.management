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
  conMoneySide,
  tenantProjectScope,
} from '../../../modules/contracts/persistence/policies.js';
import { SERIES_CODE_REGEX } from './record-number-counter.js';
import { tenants } from './tenants.js';

const at = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

/**
 * One gap-free counter per contract and record series, for records only the contract's money side
 * reads. The project-wide counter is read by everyone on the project, so a number taken from it
 * would say that such a record exists. Written only by `NumberingService.allocateContractNumber`.
 * Class CON: to anyone who is not a contracting party there is no row.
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
    conMoneySide(table),
  ],
).enableRLS();
