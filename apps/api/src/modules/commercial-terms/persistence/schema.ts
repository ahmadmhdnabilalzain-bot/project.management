/**
 * Contract terms, notices and events (`docs/design/commercial.md`, C-3). Terms and events are
 * insert-only: a correction is a new row. A term that states a rate or an amount has a table of its
 * own, read by the two contracting parties only (L-062).
 */
import {
  CONTRACT_EVENT_KINDS,
  MOBILISATION_KINDS,
  MONEY_TERM_KEYS,
  NOTICE_KINDS,
  NOTICE_RECIPIENTS_MAX,
  NOTICE_STATUSES,
  PERIOD_TERM_KEYS,
  RATE_TERM_KEYS,
  TERM_KEYS,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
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
  conContractParty,
  conMoneySide,
  tenantProjectScope,
} from '../../contracts/persistence/policies.js';
import { contract } from '../../contracts/persistence/schema.js';
import {
  eventInsert,
  mobilisationInsert,
  mobilisationUpdate,
  noticeInsert,
  noticeUpdate,
  termInsert,
} from './policies.js';

const placement = {
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  contractId: uuid('contract_id').notNull(),
};

const authorship = {
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
};

interface Placed {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}

const ofContract = (name: string, table: Placed) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId, table.contractId],
    foreignColumns: [contract.tenantId, contract.projectId, contract.id],
  }).onDelete('restrict');

const namedBy = (name: string, table: Placed, participant: AnyPgColumn) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId, participant],
    foreignColumns: [participants.tenantId, participants.projectId, participants.id],
  }).onDelete('restrict');

export const contractTerm = pgTable(
  'contract_term',
  {
    ...placement,
    key: text('key').notNull(),
    days: integer('days'),
    textValue: text('text_value'),
    effectiveFrom: date('effective_from').notNull(),
    clause: text('clause').notNull(),
    enteredByParticipantId: uuid('entered_by_participant_id').notNull(),
    ...authorship,
  },
  (table) => [
    index('contract_term_contract_idx').on(
      table.tenantId,
      table.projectId,
      table.contractId,
      table.key,
    ),
    check('contract_term_key_valid', inList(table.key, TERM_KEYS)),
    check(
      'contract_term_value_of_its_key',
      sql`(${inList(table.key, PERIOD_TERM_KEYS)}) = (${table.days} is not null) and (${table.days} is null) = (${table.textValue} is not null)`,
    ),
    check('contract_term_days_positive', sql`${table.days} > 0`),
    ofContract('contract_term_contract_fk', table),
    namedBy('contract_term_entered_by_fk', table, table.enteredByParticipantId),
    tenantProjectScope(table),
    conContractParty(table),
    termInsert(table),
  ],
).enableRLS();

export const contractMoneyTerm = pgTable(
  'contract_money_term',
  {
    ...placement,
    key: text('key').notNull(),
    basisPoints: integer('basis_points'),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }),
    currency: text('currency'),
    effectiveFrom: date('effective_from').notNull(),
    clause: text('clause').notNull(),
    enteredByParticipantId: uuid('entered_by_participant_id').notNull(),
    ...authorship,
  },
  (table) => [
    index('contract_money_term_contract_idx').on(
      table.tenantId,
      table.projectId,
      table.contractId,
      table.key,
    ),
    check('contract_money_term_key_valid', inList(table.key, MONEY_TERM_KEYS)),
    check(
      'contract_money_term_value_of_its_key',
      sql`(${inList(table.key, RATE_TERM_KEYS)}) = (${table.basisPoints} is not null) and (${table.basisPoints} is null) = (${table.amountMinor} is not null) and (${table.amountMinor} is null) = (${table.currency} is null)`,
    ),
    check('contract_money_term_rate_range', sql`${table.basisPoints} between 0 and 10000`),
    check('contract_money_term_not_negative', sql`${table.amountMinor} >= 0`),
    check('contract_money_term_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    ofContract('contract_money_term_contract_fk', table),
    namedBy('contract_money_term_entered_by_fk', table, table.enteredByParticipantId),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    termInsert(table),
  ],
).enableRLS();

export const contractNotice = pgTable(
  'contract_notice',
  {
    ...placement,
    number: integer('number').notNull(),
    kind: text('kind').notNull(),
    subject: text('subject').notNull(),
    clause: text('clause').notNull(),
    servedOn: date('served_on').notNull(),
    servedByParticipantId: uuid('served_by_participant_id').notNull(),
    servedToParticipantIds: uuid('served_to_participant_ids').array().notNull(),
    replyPeriod: text('reply_period'),
    replyDueOn: date('reply_due_on'),
    status: text('status').notNull().default('open'),
    closedOn: date('closed_on'),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...authorship,
  },
  (table) => [
    unique('contract_notice_number_uq').on(table.tenantId, table.contractId, table.number),
    index('contract_notice_served_idx').on(table.tenantId, table.projectId, table.servedOn),
    check('contract_notice_kind_valid', inList(table.kind, NOTICE_KINDS)),
    check('contract_notice_status_valid', inList(table.status, NOTICE_STATUSES)),
    check('contract_notice_reply_period_valid', inList(table.replyPeriod, PERIOD_TERM_KEYS)),
    check(
      'contract_notice_due_with_period',
      sql`(${table.replyPeriod} is null) = (${table.replyDueOn} is null)`,
    ),
    check(
      'contract_notice_closed_has_date',
      sql`(${table.status} = 'open') = (${table.closedOn} is null)`,
    ),
    check('contract_notice_closed_after_served', sql`${table.closedOn} >= ${table.servedOn}`),
    check(
      'contract_notice_recipients',
      sql`cardinality(${table.servedToParticipantIds}) between 1 and ${sql.raw(String(NOTICE_RECIPIENTS_MAX))}`,
    ),
    ofContract('contract_notice_contract_fk', table),
    namedBy('contract_notice_served_by_fk', table, table.servedByParticipantId),
    tenantProjectScope(table),
    conContractParty(table),
    noticeInsert(table),
    noticeUpdate(table),
  ],
).enableRLS();

export const contractEvent = pgTable(
  'contract_event',
  {
    ...placement,
    kind: text('kind').notNull(),
    onDate: date('on_date').notNull(),
    note: text('note'),
    recordedByParticipantId: uuid('recorded_by_participant_id').notNull(),
    ...authorship,
  },
  (table) => [
    index('contract_event_contract_idx').on(table.tenantId, table.projectId, table.contractId),
    check('contract_event_kind_valid', inList(table.kind, CONTRACT_EVENT_KINDS)),
    ofContract('contract_event_contract_fk', table),
    namedBy('contract_event_recorded_by_fk', table, table.recordedByParticipantId),
    tenantProjectScope(table),
    conContractParty(table),
    eventInsert(table),
  ],
).enableRLS();

export const mobilisationItem = pgTable(
  'mobilisation_item',
  {
    ...placement,
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    dueOn: date('due_on').notNull(),
    /** The date first set. No grant lets it be updated. */
    firstDueOn: date('first_due_on').notNull(),
    doneOn: date('done_on'),
    withdrawn: boolean('withdrawn').notNull().default(false),
    addedByParticipantId: uuid('added_by_participant_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...authorship,
  },
  (table) => [
    index('mobilisation_item_contract_idx').on(
      table.tenantId,
      table.projectId,
      table.contractId,
      table.dueOn,
    ),
    check('mobilisation_item_kind_valid', inList(table.kind, MOBILISATION_KINDS)),
    ofContract('mobilisation_item_contract_fk', table),
    namedBy('mobilisation_item_added_by_fk', table, table.addedByParticipantId),
    tenantProjectScope(table),
    conContractParty(table),
    mobilisationInsert(table),
    mobilisationUpdate(table),
  ],
).enableRLS();
