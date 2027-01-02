import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { AI_ALLOWED_CLASSES, AI_FEATURES, ASSISTANT_LIMITS } from '@pm/contracts';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, inList, tenantIdColumn, tenantPolicy } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';

/** Tables shared by the AI features (design `docs/design/project-assistant.md` §2.2). */
const versionColumns = () => ({
  ...actorColumns(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  rowVersion: integer('row_version').notNull().default(1),
});
const microUsd = (name: string) => bigint(name, { mode: 'number' }).notNull().default(0);

export const aiFeatureSettings = pgTable(
  'ai_feature_settings',
  {
    tenantId: tenantIdColumn(),
    feature: text('feature').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    maxClass: text('max_class').notNull().default('S1'),
    retentionDays: integer('retention_days')
      .notNull()
      .default(ASSISTANT_LIMITS.defaultRetentionDays),
    monthlyBudgetMicroUsd: microUsd('monthly_budget_micro_usd'),
    acceptedBy: uuid('accepted_by'),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    statementVersion: text('statement_version'),
    ...versionColumns(),
  },
  (table) => [
    primaryKey({ name: 'ai_feature_settings_pk', columns: [table.tenantId, table.feature] }),
    check('ai_feature_settings_feature_valid', inList(table.feature, AI_FEATURES)),
    check('ai_feature_settings_class_valid', inList(table.maxClass, AI_ALLOWED_CLASSES)),
    check(
      'ai_feature_settings_retention_range',
      sql`${table.retentionDays} between 0 and ${sql.raw(String(ASSISTANT_LIMITS.maxRetentionDays))}`,
    ),
    check('ai_feature_settings_budget_not_negative', sql`${table.monthlyBudgetMicroUsd} >= 0`),
    check(
      'ai_feature_settings_enabled_needs_budget',
      sql`not ${table.enabled} or ${table.monthlyBudgetMicroUsd} > 0`,
    ),
    check(
      'ai_feature_settings_enabled_needs_acceptance',
      sql`not ${table.enabled} or (${table.acceptedBy} is not null and ${table.statementVersion} is not null)`,
    ),
    ...actorForeignKeys(table, 'ai_feature_settings'),
    tenantPolicy(table),
  ],
).enableRLS();

const projectScope = (tenantId: unknown, projectId: unknown) => {
  const scoped = sql`${tenantId} = ${currentTenantId} and ${projectId} = ${currentProjectId}`;
  return pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: scoped,
    withCheck: scoped,
  });
};

export const aiProjectFeatureSettings = pgTable(
  'ai_project_feature_settings',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    feature: text('feature').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    /** The hints only: who confirmed that the invited companies were told. */
    guestTermsConfirmedBy: uuid('guest_terms_confirmed_by'),
    guestTermsConfirmedAt: timestamp('guest_terms_confirmed_at', { withTimezone: true }),
    ...versionColumns(),
  },
  (table) => [
    primaryKey({
      name: 'ai_project_feature_settings_pk',
      columns: [table.tenantId, table.projectId, table.feature],
    }),
    foreignKey({
      name: 'ai_project_feature_settings_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    check('ai_project_feature_settings_feature_valid', inList(table.feature, AI_FEATURES)),
    check(
      'ai_project_feature_settings_hints_need_guest_terms',
      sql`not (${table.enabled} and ${table.feature} = 'hints') or ${table.guestTermsConfirmedAt} is not null`,
    ),
    ...actorForeignKeys(table, 'ai_project_feature_settings'),
    projectScope(table.tenantId, table.projectId),
  ],
).enableRLS();

export const aiBudgetPeriods = pgTable(
  'ai_budget_periods',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    feature: text('feature').notNull(),
    periodStart: date('period_start').notNull(),
    limitMicroUsd: microUsd('limit_micro_usd'),
    reservedMicroUsd: microUsd('reserved_micro_usd'),
    spentMicroUsd: microUsd('spent_micro_usd'),
    overshootMicroUsd: microUsd('overshoot_micro_usd'),
  },
  (table) => [
    unique('ai_budget_periods_month_uq').on(table.tenantId, table.feature, table.periodStart),
    unique('ai_budget_periods_tenant_id_uq').on(table.tenantId, table.id),
    check('ai_budget_periods_feature_valid', inList(table.feature, AI_FEATURES)),
    check(
      'ai_budget_periods_within_limit',
      sql`${table.reservedMicroUsd} + ${table.spentMicroUsd} <= ${table.limitMicroUsd}`,
    ),
    check(
      'ai_budget_periods_not_negative',
      sql`${table.reservedMicroUsd} >= 0 and ${table.spentMicroUsd} >= 0 and ${table.overshootMicroUsd} >= 0`,
    ),
    tenantPolicy(table),
  ],
).enableRLS();

export const AI_RESERVATION_STATES = ['reserved', 'settled', 'released'] as const;

export const aiBudgetReservations = pgTable(
  'ai_budget_reservations',
  {
    tenantId: tenantIdColumn(),
    turnId: uuid('turn_id').notNull(),
    /** Who asked: counted for the hourly limit, which deleting a conversation must not reset. */
    askedBy: uuid('asked_by'),
    periodId: uuid('period_id').notNull(),
    amountMicroUsd: microUsd('amount_micro_usd'),
    state: text('state').notNull().default('reserved'),
    reservedAt: timestamp('reserved_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    settledMicroUsd: bigint('settled_micro_usd', { mode: 'number' }),
  },
  (table) => [
    primaryKey({ name: 'ai_budget_reservations_pk', columns: [table.tenantId, table.turnId] }),
    foreignKey({
      name: 'ai_budget_reservations_period_fk',
      columns: [table.tenantId, table.periodId],
      foreignColumns: [aiBudgetPeriods.tenantId, aiBudgetPeriods.id],
    }),
    index('ai_budget_reservations_period_idx').on(table.tenantId, table.periodId),
    index('ai_budget_reservations_open_idx')
      .on(table.tenantId, table.expiresAt)
      .where(sql`${table.state} = 'reserved'`),
    index('ai_budget_reservations_asked_idx').on(table.tenantId, table.askedBy, table.reservedAt),
    check('ai_budget_reservations_state_valid', inList(table.state, AI_RESERVATION_STATES)),
    check('ai_budget_reservations_amount_positive', sql`${table.amountMicroUsd} > 0`),
    tenantPolicy(table),
  ],
).enableRLS();
