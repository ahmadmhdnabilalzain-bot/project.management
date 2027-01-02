/**
 * The cost of a non-conformance report (design `docs/design/04-quality.md` §2.6 and §3.3).
 *
 * `ncr_costs` is CON: it holds the amount, and only the two companies of the contract read it; the
 * employer alone writes it, so nobody decides what it is itself charged. `ncr_cost_deciders` is WSH
 * and insert-only: who decided, so that none of them closes the report, read without the money.
 */
import { NCR_BACKCHARGE_DECISIONS, NCR_COST_PATHS, NCR_NO_CONTRACT_BASES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../../platform/database/schema/common.js';
import { ncrs } from '../../../../platform/database/schema/ncrs.js';
import { users } from '../../../../platform/database/schema/users.js';
import {
  activeEmployerOf,
  conContractParty,
  conMoneySide,
  pmApp,
  tenantProjectScope,
} from '../../../contracts/persistence/policies.js';
import { contract } from '../../../contracts/persistence/schema.js';

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const ncrCosts = pgTable(
  'ncr_costs',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ncrId: uuid('ncr_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    decision: text('decision').notNull(),
    /** Why nothing is charged, for `none_required`. */
    noChargeBasis: text('no_charge_basis'),
    /** May name a price, so it lives on this row only. */
    reason: text('reason').notNull(),
    /** Salts the audit hash of the decision (AC-NC-10). Written once, never in the audit log. */
    traceSalt: text('trace_salt').notNull(),
    estimatedCostMinor: bigint('estimated_cost_minor', { mode: 'bigint' }),
    currency: text('currency'),
    decidedBy: uuid('decided_by').notNull(),
    decidedAt: instant('decided_at').notNull(),
  },
  (table) => {
    const row = { tenantId: table.tenantId, contractId: table.contractId };
    return [
      primaryKey({ name: 'ncr_costs_pk', columns: [table.tenantId, table.ncrId] }),
      check('ncr_costs_decision_valid', inList(table.decision, NCR_BACKCHARGE_DECISIONS)),
      check('ncr_costs_basis_valid', inList(table.noChargeBasis, NCR_NO_CONTRACT_BASES)),
      check('ncr_costs_reason_present', sql`length(btrim(${table.reason})) > 0`),
      check('ncr_costs_salt_complete', sql`length(${table.traceSalt}) = 64`),
      check('ncr_costs_amount_not_negative', sql`${table.estimatedCostMinor} >= 0`),
      check('ncr_costs_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
      check(
        'ncr_costs_amount_has_currency',
        sql`(${table.estimatedCostMinor} is null) = (${table.currency} is null)`,
      ),
      check(
        'ncr_costs_estimate_has_amount',
        sql`(${table.decision} = 'estimated') = (${table.estimatedCostMinor} is not null)`,
      ),
      check(
        'ncr_costs_no_charge_has_basis',
        sql`(${table.decision} = 'none_required') = (${table.noChargeBasis} is not null)`,
      ),
      foreignKey({
        name: 'ncr_costs_ncr_fk',
        columns: [table.tenantId, table.projectId, table.ncrId],
        foreignColumns: [ncrs.tenantId, ncrs.projectId, ncrs.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'ncr_costs_contract_fk',
        columns: [table.tenantId, table.projectId, table.contractId],
        foreignColumns: [contract.tenantId, contract.projectId, contract.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'ncr_costs_decided_by_fk',
        columns: [table.tenantId, table.decidedBy],
        foreignColumns: [users.tenantId, users.id],
      }).onDelete('restrict'),
      tenantProjectScope(table),
      conContractParty(row),
      // The amount is read by the two contracting companies only, not by an adviser on the contract.
      conMoneySide(row),
      pgPolicy('con_employer_insert', {
        as: 'restrictive',
        for: 'insert',
        to: pmApp,
        withCheck: activeEmployerOf(row),
      }),
      pgPolicy('con_employer_update', {
        as: 'restrictive',
        for: 'update',
        to: pmApp,
        using: activeEmployerOf(row),
        withCheck: activeEmployerOf(row),
      }),
    ];
  },
).enableRLS();

export const ncrCostDeciders = pgTable(
  'ncr_cost_deciders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ncrId: uuid('ncr_id').notNull(),
    userId: uuid('user_id').notNull(),
    path: text('path').notNull(),
    decidedAt: instant('decided_at').notNull(),
  },
  (table) => [
    check('ncr_cost_deciders_path_valid', inList(table.path, NCR_COST_PATHS)),
    foreignKey({
      name: 'ncr_cost_deciders_ncr_fk',
      columns: [table.tenantId, table.projectId, table.ncrId],
      foreignColumns: [ncrs.tenantId, ncrs.projectId, ncrs.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ncr_cost_deciders_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
  ],
).enableRLS();
