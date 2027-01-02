/**
 * What an incident costs (design `04-hse-incidents.md` §3.9): class CON. The amount lives here and
 * nowhere else; the incident carries only `has_cost`, which the database sets. An entry is
 * withdrawn, never deleted, so the flag cannot drift.
 */
import { INCIDENT_CLAIM_STATUSES, INCIDENT_COST_KINDS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
  check,
} from 'drizzle-orm/pg-core';
import { contract } from '../../../modules/contracts/persistence/schema.js';
import {
  callerIsActive,
  conContractParty,
  conMoneySide,
  pmApp,
} from '../../../modules/contracts/persistence/policies.js';
import { inList, tenantIdColumn } from './common.js';
import { tenantProjectScope } from './permits.js';
import { incidents } from './incidents.js';
import { organisations } from './organisations.js';
import { users } from './users.js';

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const incidentCosts = pgTable(
  'incident_costs',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    incidentId: uuid('incident_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    bearingOrgId: uuid('bearing_org_id').notNull(),
    kind: text('cost_kind').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    incurredOn: date('incurred_on').notNull(),
    note: text('note').notNull(),
    language: text('language').notNull(),
    claimStatus: text('claim_status').notNull(),
    claimReference: text('claim_reference'),
    createdBy: uuid('created_by').notNull(),
    createdAt: instant('created_at').notNull(),
    withdrawnBy: uuid('withdrawn_by'),
    withdrawnAt: instant('withdrawn_at'),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: instant('updated_at').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    index('incident_costs_incident_idx').on(table.tenantId, table.projectId, table.incidentId),
    index('incident_costs_contract_idx').on(table.tenantId, table.contractId),
    foreignKey({
      name: 'incident_costs_incident_fk',
      columns: [table.tenantId, table.projectId, table.incidentId],
      foreignColumns: [incidents.tenantId, incidents.projectId, incidents.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_costs_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_costs_bearing_fk',
      columns: [table.tenantId, table.bearingOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_costs_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('incident_costs_kind_valid', inList(table.kind, INCIDENT_COST_KINDS)),
    check('incident_costs_claim_valid', inList(table.claimStatus, INCIDENT_CLAIM_STATUSES)),
    check('incident_costs_lang_valid', sql`${table.language} in ('en', 'ar')`),
    check('incident_costs_amount_valid', sql`${table.amountMinor} > 0`),
    check('incident_costs_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      'incident_costs_withdrawal_valid',
      sql`(${table.withdrawnBy} is null) = (${table.withdrawnAt} is null)`,
    ),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    // A suspended party keeps its reading and writes nothing new.
    pgPolicy('active_writer_insert', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      withCheck: callerIsActive(table),
    }),
    pgPolicy('active_writer_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: callerIsActive(table),
      withCheck: callerIsActive(table),
    }),
  ],
);
