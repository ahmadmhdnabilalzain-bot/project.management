/**
 * Bonds and insurance (`docs/design/commercial.md`). What exists and until when is CON, read by
 * every party of the contract. Amounts and numbers are sibling tables read by the two contracting
 * parties only (L-062). The contracting parties write; nothing is ever deleted.
 */
import {
  BOND_KINDS,
  INSURANCE_CLASSES,
  SECURITY_STATUSES,
  SECURITY_NAME_MAX,
  SECURITY_NUMBER_MAX,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { participants } from '../../../platform/database/schema/participants.js';
import {
  callerIsActive,
  conContractParty,
  conMoneySide,
  onContract,
  pmApp,
  tenantProjectScope,
} from '../../contracts/persistence/policies.js';
import { contract } from '../../contracts/persistence/schema.js';
import { MONEY_SIDE_ROLES } from '../../contracts/contract-values.js';

interface ContractRow {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}

/** Only an active contracting party of the contract writes. */
const byContractingParty = (table: ContractRow) =>
  sql`${onContract(table, MONEY_SIDE_ROLES)} and ${callerIsActive(table)}`;

const writtenByContractingParty = (table: ContractRow) => [
  pgPolicy('con_party_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: byContractingParty(table),
  }),
  pgPolicy('con_party_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: byContractingParty(table),
    withCheck: byContractingParty(table),
  }),
];

const placement = {
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  contractId: uuid('contract_id').notNull(),
};

const record = {
  status: text('status').notNull().default('active'),
  endReason: text('end_reason'),
  expiresOn: date('expires_on').notNull(),
  recordedByParticipantId: uuid('recorded_by_participant_id').notNull(),
  rowVersion: integer('row_version').notNull().default(1),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const bond = pgTable(
  'bond',
  {
    ...placement,
    kind: text('kind').notNull(),
    issuerName: text('issuer_name').notNull(),
    issuedOn: date('issued_on').notNull(),
    requiredUntil: date('required_until'),
    ...record,
  },
  (table) => [
    unique('bond_scope_uq').on(table.tenantId, table.projectId, table.contractId, table.id),
    index('bond_contract_idx').on(table.tenantId, table.projectId, table.contractId),
    check('bond_kind_valid', inList(table.kind, BOND_KINDS)),
    check('bond_status_valid', inList(table.status, SECURITY_STATUSES)),
    check(
      'bond_ended_has_reason',
      sql`(${table.status} <> 'active') = (${table.endReason} is not null)`,
    ),
    check('bond_dates_in_order', sql`${table.expiresOn} >= ${table.issuedOn}`),
    check(
      'bond_issuer_length',
      sql`length(${table.issuerName}) between 1 and ${sql.raw(String(SECURITY_NAME_MAX))}`,
    ),
    foreignKey({
      name: 'bond_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bond_recorded_by_fk',
      columns: [table.tenantId, table.projectId, table.recordedByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    // The warning job lists what is expiring before it acts inside the project's own scope.
    pgPolicy('bond_due_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} = 'active'`,
    }),
    tenantProjectScope(table),
    conContractParty(table),
    ...writtenByContractingParty(table),
  ],
).enableRLS();

export const insurancePolicy = pgTable(
  'insurance_policy',
  {
    ...placement,
    class: text('class').notNull(),
    insurerName: text('insurer_name').notNull(),
    insuredParties: text('insured_parties').notNull(),
    startsOn: date('starts_on').notNull(),
    ...record,
  },
  (table) => [
    unique('insurance_policy_scope_uq').on(
      table.tenantId,
      table.projectId,
      table.contractId,
      table.id,
    ),
    index('insurance_policy_contract_idx').on(table.tenantId, table.projectId, table.contractId),
    check('insurance_policy_class_valid', inList(table.class, INSURANCE_CLASSES)),
    check('insurance_policy_status_valid', inList(table.status, SECURITY_STATUSES)),
    check(
      'insurance_policy_ended_has_reason',
      sql`(${table.status} <> 'active') = (${table.endReason} is not null)`,
    ),
    check('insurance_policy_dates_in_order', sql`${table.expiresOn} >= ${table.startsOn}`),
    foreignKey({
      name: 'insurance_policy_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'insurance_policy_recorded_by_fk',
      columns: [table.tenantId, table.projectId, table.recordedByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    pgPolicy('insurance_policy_due_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} = 'active'`,
    }),
    tenantProjectScope(table),
    conContractParty(table),
    ...writtenByContractingParty(table),
  ],
).enableRLS();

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

/** The bond or the policy a history row or a warning belongs to: exactly one of the two. */
const subject = {
  bondId: uuid('bond_id'),
  policyId: uuid('policy_id'),
};

interface SubjectRow {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
  readonly bondId: AnyPgColumn;
  readonly policyId: AnyPgColumn;
}

const subjectKeys = (name: string, table: SubjectRow) => [
  check(`${name}_one_subject`, sql`num_nonnulls(${table.bondId}, ${table.policyId}) = 1`),
  foreignKey({
    name: `${name}_bond_fk`,
    columns: [table.tenantId, table.projectId, table.contractId, table.bondId],
    foreignColumns: [bond.tenantId, bond.projectId, bond.contractId, bond.id],
  }).onDelete('restrict'),
  foreignKey({
    name: `${name}_policy_fk`,
    columns: [table.tenantId, table.projectId, table.contractId, table.policyId],
    foreignColumns: [
      insurancePolicy.tenantId,
      insurancePolicy.projectId,
      insurancePolicy.contractId,
      insurancePolicy.id,
    ],
  }).onDelete('restrict'),
];

/** Each time the expiry was moved later. Insert-only. */
export const securityExtension = pgTable(
  'security_extension',
  {
    ...placement,
    ...subject,
    previousExpiresOn: date('previous_expires_on').notNull(),
    expiresOn: date('expires_on').notNull(),
    reason: text('reason').notNull(),
    recordedByParticipantId: uuid('recorded_by_participant_id').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('security_extension_later', sql`${table.expiresOn} > ${table.previousExpiresOn}`),
    ...subjectKeys('security_extension', table),
    tenantProjectScope(table),
    conContractParty(table),
    pgPolicy('con_party_insert', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      withCheck: byContractingParty(table),
    }),
  ],
).enableRLS();

/** A warning that was sent, so that it is sent once for a security and an expiry date. */
export const expiryNotice = pgTable(
  'expiry_notice',
  {
    ...placement,
    id: uuid('id').primaryKey().defaultRandom(),
    ...subject,
    warning: text('warning').notNull(),
    expiresOn: date('expires_on').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('expiry_notice_once_uq')
      .on(table.tenantId, table.bondId, table.policyId, table.warning, table.expiresOn)
      .nullsNotDistinct(),
    ...subjectKeys('expiry_notice', table),
    // So that the job lists only what was not sent: ids, the warning and the date.
    pgPolicy('expiry_notice_for_tick', { for: 'select', to: 'pm_timer', using: sql`true` }),
    tenantProjectScope(table),
    conContractParty(table),
  ],
).enableRLS();
