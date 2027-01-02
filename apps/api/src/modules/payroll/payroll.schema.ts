import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import type { RulePackPin } from '@pm/payroll';
import { actorColumns, inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { personRecords } from '../staff-documents/person.schema.js';
import { PAY_LINE_STATUSES, PAY_RUN_STATUSES } from './vocabulary.js';

/**
 * A company's pay runs (design `docs/design/payroll.md` sections 1, 9 and 12). Class PRV with no
 * project: only the employing company reads them, and no grant is ever written for them. No amount
 * is a column: every figure of a line is sealed under the person's data key.
 */

const pmApp = pgRole('pm_app').existing();

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
});

const holderPolicies = (table: { readonly tenantId: unknown; readonly ownerOrgId: unknown }) => [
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
];

export const payRuns = pgTable(
  'pay_run',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    /** The employing company. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The first day of the month that is paid. */
    month: date('month').notNull(),
    status: text('status').notNull().default('draft'),
    /** The rule packs every figure of the run came from (ADR-0006). */
    rulePacks: jsonb('rule_packs').$type<readonly RulePackPin[]>().notNull(),
    /** False while any of those figures is unchecked by a professional. */
    rulesVerified: boolean('rules_verified').notNull(),
    /** Who worked the figures out, who handed them to finance and who approved them. */
    calculatedBy: uuid('calculated_by'),
    submittedBy: uuid('submitted_by'),
    approvedBy: uuid('approved_by'),
    /** Why finance sent the run back; private to the company like everything here. */
    returnReason: text('return_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    // A line proves through this key that it has the holder of its run.
    unique('pay_run_holder_key').on(table.tenantId, table.ownerOrgId, table.id),
    // One run for each company and month. A correction of a paid month is a line of a later run,
    // so a second run must not pay the month again.
    unique('pay_run_month_unique').on(table.tenantId, table.ownerOrgId, table.month),
    foreignKey({
      name: 'pay_run_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check('pay_run_month_first_day', sql`extract(day from ${table.month}) = 1`),
    check('pay_run_status_valid', inList(table.status, PAY_RUN_STATUSES)),
    check(
      'pay_run_rule_packs_valid',
      sql`jsonb_typeof(${table.rulePacks}) = 'array' and jsonb_array_length(${table.rulePacks}) > 0`,
    ),
    // The second person (design section 9), whatever the screen or the service says.
    check(
      'pay_run_submitter_named',
      sql`${table.status} in ('draft', 'calculated') or ${table.submittedBy} is not null`,
    ),
    check(
      'pay_run_second_person',
      sql`${table.status} in ('draft', 'calculated', 'in_review') or (${table.approvedBy} is not null and ${table.approvedBy} is distinct from ${table.submittedBy} and ${table.approvedBy} is distinct from ${table.calculatedBy})`,
    ),
    check(
      'pay_run_return_reason_length',
      sql`${table.returnReason} is null or char_length(${table.returnReason}) between 1 and 500`,
    ),
    ...holderPolicies(table),
  ],
).enableRLS();

export const payLines = pgTable(
  'pay_line',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The holder's own employee: a company pays nobody else's (design section 1). */
    employerOrgId: uuid('employer_org_id').notNull(),
    runId: uuid('run_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    /** `person_record.id`: whose data key seals the figures. */
    personId: uuid('person_id').notNull(),
    status: text('status').notNull(),
    /** Parts, totals, blockers and warnings: all of them can carry an amount. */
    sealed: bytea('sealed').notNull(),
  },
  (table) => [
    unique('pay_line_run_worker_unique').on(table.tenantId, table.runId, table.workerId),
    index('pay_line_run_idx').on(table.tenantId, table.ownerOrgId, table.runId),
    foreignKey({
      name: 'pay_line_run_fk',
      columns: [table.tenantId, table.ownerOrgId, table.runId],
      foreignColumns: [payRuns.tenantId, payRuns.ownerOrgId, payRuns.id],
    }),
    // Holder, employer, worker and person are one and the same record.
    foreignKey({
      name: 'pay_line_person_fk',
      columns: [
        table.tenantId,
        table.ownerOrgId,
        table.employerOrgId,
        table.workerId,
        table.personId,
      ],
      foreignColumns: [
        personRecords.tenantId,
        personRecords.ownerOrgId,
        personRecords.employerOrgId,
        personRecords.workerId,
        personRecords.id,
      ],
    }),
    check('pay_line_own_employee', sql`${table.employerOrgId} = ${table.ownerOrgId}`),
    check('pay_line_status_valid', inList(table.status, PAY_LINE_STATUSES)),
    check('pay_line_sealed_size', sql`octet_length(${table.sealed}) between 30 and 70000`),
    ...holderPolicies(table),
  ],
).enableRLS();

/**
 * The pay terms of one worker, as revisions that are only ever added: who changed what and when
 * stays on the record, and the second person of a run is checked against it. The wage is sealed
 * under the person's data key; no amount is a column.
 */
export const payProfiles = pgTable(
  'pay_profile',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    /** `person_record.id`: whose data key seals the wage. */
    personId: uuid('person_id').notNull(),
    revision: integer('revision').notNull(),
    /** The first day of the month these terms start with. */
    effectiveFrom: date('effective_from').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    dailyMinutes: integer('daily_minutes').notNull(),
    /** ISO weekday of the weekly rest day. */
    restDay: integer('rest_day').notNull(),
    shiftWorker: boolean('shift_worker').notNull(),
    unpaidBreakMinutes: integer('unpaid_break_minutes').notNull(),
    sealed: bytea('sealed').notNull(),
    /** Random; goes into the audit log's hash of the wage, so that no wage can be guessed. */
    traceSalt: text('trace_salt').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    // Two people saving at once: one revision number, so one of them is told to look again.
    unique('pay_profile_revision_unique').on(
      table.tenantId,
      table.ownerOrgId,
      table.workerId,
      table.revision,
    ),
    foreignKey({
      name: 'pay_profile_person_fk',
      columns: [
        table.tenantId,
        table.ownerOrgId,
        table.employerOrgId,
        table.workerId,
        table.personId,
      ],
      foreignColumns: [
        personRecords.tenantId,
        personRecords.ownerOrgId,
        personRecords.employerOrgId,
        personRecords.workerId,
        personRecords.id,
      ],
    }),
    check('pay_profile_own_employee', sql`${table.employerOrgId} = ${table.ownerOrgId}`),
    check('pay_profile_revision_positive', sql`${table.revision} > 0`),
    check('pay_profile_month_first_day', sql`extract(day from ${table.effectiveFrom}) = 1`),
    check(
      'pay_profile_dates_ordered',
      sql`${table.endDate} is null or ${table.endDate} >= ${table.startDate}`,
    ),
    check('pay_profile_daily_minutes', sql`${table.dailyMinutes} between 60 and 720`),
    check('pay_profile_rest_day', sql`${table.restDay} between 1 and 7`),
    check('pay_profile_break', sql`${table.unpaidBreakMinutes} between 0 and 180`),
    check('pay_profile_sealed_size', sql`octet_length(${table.sealed}) between 30 and 2000`),
    check('pay_profile_salt', sql`${table.traceSalt} ~ '^[0-9a-f]{64}$'`),
    ...holderPolicies(table),
  ],
).enableRLS();

/**
 * The lines of a run as they were when it was marked sent to the bank. A rejection lets the run be
 * worked out again, which replaces its lines; these stay. Written by a trigger, never changed.
 */
export const payLinesSent = pgTable(
  'pay_line_sent',
  {
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    runId: uuid('run_id').notNull(),
    /** `pay_run.row_version` before it was marked sent: one run can be sent more than once. */
    runVersion: integer('run_version').notNull(),
    /** `pay_line.id`, which the sealed figures are bound to. */
    lineId: uuid('line_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    personId: uuid('person_id').notNull(),
    sealed: bytea('sealed').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'pay_line_sent_pk',
      columns: [table.tenantId, table.runId, table.runVersion, table.lineId],
    }),
    foreignKey({
      name: 'pay_line_sent_run_fk',
      columns: [table.tenantId, table.ownerOrgId, table.runId],
      foreignColumns: [payRuns.tenantId, payRuns.ownerOrgId, payRuns.id],
    }),
    ...holderPolicies(table),
  ],
).enableRLS();
