/**
 * The amounts and numbers of bonds and policies: CON on the money side, so that only the two
 * contracting parties of the contract read or write them (L-062).
 */
import { SECURITY_NUMBER_MAX } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  conContractParty,
  conMoneySide,
  tenantProjectScope,
} from '../../contracts/persistence/policies.js';
import { bond, insurancePolicy, writtenByContractingParty } from './schema.js';

const money = {
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  contractId: uuid('contract_id').notNull(),
  currency: text('currency').notNull(),
  rowVersion: integer('row_version').notNull().default(1),
  setByParticipantId: uuid('set_by_participant_id').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

const whole = (name: string) => bigint(name, { mode: 'bigint' }).notNull();

export const bondValue = pgTable(
  'bond_value',
  {
    bondId: uuid('bond_id').primaryKey(),
    ...money,
    valueMinor: whole('value_minor'),
    bondNumber: text('bond_number').notNull(),
  },
  (table) => [
    check('bond_value_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check('bond_value_not_negative', sql`${table.valueMinor} >= 0`),
    check(
      'bond_value_number_length',
      sql`length(${table.bondNumber}) between 1 and ${sql.raw(String(SECURITY_NUMBER_MAX))}`,
    ),
    // The contract of the amounts is the contract of the bond, so the policies judge the right one.
    foreignKey({
      name: 'bond_value_bond_fk',
      columns: [table.tenantId, table.projectId, table.contractId, table.bondId],
      foreignColumns: [bond.tenantId, bond.projectId, bond.contractId, bond.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    ...writtenByContractingParty(table),
  ],
).enableRLS();

export const insuranceValue = pgTable(
  'insurance_value',
  {
    policyId: uuid('policy_id').primaryKey(),
    ...money,
    policyNumber: text('policy_number').notNull(),
    limitMinor: whole('limit_minor'),
    deductibleMinor: whole('deductible_minor'),
    premiumMinor: whole('premium_minor'),
  },
  (table) => [
    check('insurance_value_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      'insurance_value_not_negative',
      sql`${table.limitMinor} >= 0 and ${table.deductibleMinor} >= 0 and ${table.premiumMinor} >= 0`,
    ),
    foreignKey({
      name: 'insurance_value_policy_fk',
      columns: [table.tenantId, table.projectId, table.contractId, table.policyId],
      foreignColumns: [
        insurancePolicy.tenantId,
        insurancePolicy.projectId,
        insurancePolicy.contractId,
        insurancePolicy.id,
      ],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    ...writtenByContractingParty(table),
  ],
).enableRLS();
