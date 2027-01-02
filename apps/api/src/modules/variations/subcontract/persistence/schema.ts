/**
 * A variation of a subcontract (design variations-and-deviations §3.4). One row, class CON: even
 * that it exists is commercial, so the consultant and the client side see nothing of it.
 * Subcontractors have no login (L-061): the main contractor, the employer of the subcontract,
 * records it. Column grants are in the migration.
 */
import {
  SUBCONTRACT_VARIATION_ORIGINS,
  SUBCONTRACT_VARIATION_STATUSES,
  VARIATION_CAUSES,
} from '@pm/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  check,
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
import { inList, tenantIdColumn } from '../../../../platform/database/schema/common.js';
import {
  currentParticipantId,
  currentPartyOrgId,
  currentUserId,
} from '../../../../platform/database/schema/current-scope.js';
import { participants } from '../../../../platform/database/schema/participants.js';
import {
  activeEmployerOf,
  conContractParty,
  conMoneySide,
  contract,
  pmApp,
  tenantProjectScope,
} from '../../../contracts/index.js';

const createdAt = (name = 'created_at') =>
  timestamp(name, { withTimezone: true }).notNull().defaultNow();

interface Columns {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
  readonly raisedByOrgId: AnyPgColumn;
  readonly status: AnyPgColumn;
}

const ownEmployer = (table: Columns): SQL =>
  sql`${table.raisedByOrgId} = ${currentPartyOrgId} and ${activeEmployerOf(table)}`;

export const subcontractVariation = pgTable(
  'subcontract_variations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    contractKind: text('contract_kind').notNull().default('subcontract'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    description: text('description').notNull().default(''),
    lang: text('lang').notNull(),
    origin: text('origin').notNull(),
    cause: text('cause').notNull(),
    status: text('status').notNull().default('draft'),
    timeEffectDaysClaimed: integer('time_effect_days_claimed'),
    ref: text('ref'),
    workflowInstanceId: uuid('workflow_instance_id'),
    raisedByOrgId: uuid('raised_by_org_id').notNull(),
    raisedByParticipantId: uuid('raised_by_participant_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    /** Everyone who changed it. With the creator and the senders they never assess it. */
    editedBy: uuid('edited_by')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: createdAt(),
    updatedAt: createdAt('updated_at'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    index('subcontract_variations_list_idx').on(
      table.tenantId,
      table.contractId,
      table.createdAt,
      table.id,
    ),
    check('subcontract_variations_contract_kind', sql`${table.contractKind} = 'subcontract'`),
    check(
      'subcontract_variations_title_given',
      sql`coalesce(btrim(${table.titleEn}), '') <> '' or coalesce(btrim(${table.titleAr}), '') <> ''`,
    ),
    check('subcontract_variations_lang_valid', inList(table.lang, ['en', 'ar'])),
    check(
      'subcontract_variations_origin_valid',
      inList(table.origin, SUBCONTRACT_VARIATION_ORIGINS),
    ),
    check('subcontract_variations_cause_valid', inList(table.cause, VARIATION_CAUSES)),
    check(
      'subcontract_variations_status_valid',
      inList(table.status, SUBCONTRACT_VARIATION_STATUSES),
    ),
    // A number is given at the first submission, and what was submitted keeps it.
    check(
      'subcontract_variations_sent_has_number',
      sql`${table.status} in ('draft', 'withdrawn') or ${table.ref} is not null`,
    ),
    unique('subcontract_variations_ref_uq').on(table.tenantId, table.contractId, table.ref),
    check(
      'subcontract_variations_days_valid',
      sql`${table.timeEffectDaysClaimed} between 0 and 3650`,
    ),
    check('subcontract_variations_row_version_positive', sql`${table.rowVersion} >= 1`),
    foreignKey({
      name: 'subcontract_variations_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'subcontract_variations_contract_kind_fk',
      columns: [table.tenantId, table.contractId, table.contractKind],
      foreignColumns: [contract.tenantId, contract.id, contract.kind],
    }).onDelete('restrict'),
    foreignKey({
      name: 'subcontract_variations_raised_by_fk',
      columns: [table.tenantId, table.projectId, table.raisedByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    pgPolicy('subcontract_variation_insert', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      // The person and the company that wrote it are the caller's own.
      withCheck: sql`${ownEmployer(table)} and ${table.status} = 'draft' and ${table.raisedByParticipantId} = ${currentParticipantId} and ${table.createdBy} = ${currentUserId}`,
    }),
    // A withdrawn record and an approved one are kept as they were.
    pgPolicy('subcontract_variation_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: sql`${ownEmployer(table)} and ${table.status} not in ('approved', 'withdrawn')`,
      withCheck: ownEmployer(table),
    }),
  ],
).enableRLS();
