import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  inList,
  tenantIdColumn,
  tenantPolicy,
} from '../../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentPrincipalKeys,
} from '../../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../../platform/database/schema/organisations.js';
import { projects } from '../../../../platform/database/schema/projects.js';
import { users } from '../../../../platform/database/schema/users.js';
import { NOTIFICATION_CLASSES, NOTIFICATION_URGENCIES } from '../domain/notification-class.js';

const pmApp = pgRole('pm_app').existing();
const pmNotificationDefiner = pgRole('pm_notification_definer').existing();

const classNames = Object.keys(NOTIFICATION_CLASSES);

/** The reader is this person: `user:<id>` among the keys the request bound. Unset matches nothing. */
const isRecipient = (recipient: AnyPgColumn): SQL =>
  sql`'user:' || ${recipient}::text = any(${currentPrincipalKeys})`;

/**
 * One in-app notification of one person (ADR-0015 D8, amended 2026-12-22). It holds references
 * and S0 params only: titles, names and reference numbers are asked of the owning module when
 * the row is read.
 *
 * Class TEN with `project_id` nullable, because one person's feed spans projects. Reading and
 * updating are held to the recipient and to the organisation the row was made for; inserting is
 * open to the planner, which binds only the tenant.
 */
export const notifications = pgTable(
  'notification',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    projectId: uuid('project_id'),
    recipientUserId: uuid('recipient_user_id').notNull(),
    /** The order of the feed and the watermark of "read all". */
    seq: bigint('seq', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
    eventId: uuid('event_id').notNull(),
    typeKey: text('type_key').notNull(),
    class: text('class').notNull(),
    urgency: text('urgency').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    params: jsonb('params').notNull(),
    reasons: text('reasons').array().notNull(),
    groupKey: text('group_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (table) => [
    check('notification_class_valid', inList(table.class, classNames)),
    check('notification_urgency_valid', inList(table.urgency, NOTIFICATION_URGENCIES)),
    // A backstop: the planner refuses params over 1 KB, measured before jsonb adds its spacing.
    check(
      'notification_params_small',
      sql`jsonb_typeof(${table.params}) = 'object' and octet_length(${table.params}::text) <= 2048`,
    ),
    // The same event reaches the same person once.
    unique('notification_recipient_event_uq').on(
      table.tenantId,
      table.recipientUserId,
      table.eventId,
    ),
    index('notification_feed_idx').on(table.tenantId, table.recipientUserId, table.seq.desc()),
    index('notification_unread_idx')
      .on(table.tenantId, table.recipientUserId, table.seq.desc())
      .where(sql`${table.readAt} is null`),
    // The run a notice belongs to (ADR-0015 D4 "Grouping").
    index('notification_group_idx').on(
      table.tenantId,
      table.recipientUserId,
      table.groupKey,
      table.typeKey,
      table.seq,
    ),
    foreignKey({
      name: 'notification_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'notification_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'notification_recipient_fk',
      columns: [table.tenantId, table.recipientUserId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    tenantPolicy(table),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'select',
      to: pmApp,
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
    pgPolicy('prv_owner_org_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
    pgPolicy('recipient_only', {
      as: 'restrictive',
      for: 'select',
      to: pmApp,
      using: isRecipient(table.recipientUserId),
    }),
    pgPolicy('recipient_only_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: isRecipient(table.recipientUserId),
      withCheck: isRecipient(table.recipientUserId),
    }),
  ],
).enableRLS();

/** A person's choice for one class and channel. The class locks are code (ADR-0015 D4).
 *
 * Only the person reads or writes them. The planner asks `notification_muted_recipients`, whose
 * owner reads through the `definer_read` policy (ADR-0015 amendment).
 */
export const notificationPreferences = pgTable(
  'notification_preference',
  {
    tenantId: tenantIdColumn(),
    userId: uuid('user_id').notNull(),
    class: text('class').notNull(),
    channel: text('channel').notNull(),
    enabled: boolean('enabled').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    primaryKey({
      name: 'notification_preference_pk',
      columns: [table.tenantId, table.userId, table.class, table.channel],
    }),
    check('notification_preference_class_valid', inList(table.class, classNames)),
    check('notification_preference_channel_valid', inList(table.channel, ['in_app', 'email'])),
    foreignKey({
      name: 'notification_preference_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    tenantPolicy(table),
    pgPolicy('definer_read', {
      for: 'select',
      to: pmNotificationDefiner,
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('recipient_only', {
      as: 'restrictive',
      for: 'select',
      to: pmApp,
      using: isRecipient(table.userId),
    }),
    pgPolicy('recipient_only_insert', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      withCheck: isRecipient(table.userId),
    }),
    pgPolicy('recipient_only_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: isRecipient(table.userId),
      withCheck: isRecipient(table.userId),
    }),
  ],
).enableRLS();

/** A person's quiet hours, digest time and digit shape (ADR-0015 D4, D6). One row per person. */
export const notificationUserSettings = pgTable(
  'notification_user_settings',
  {
    tenantId: tenantIdColumn(),
    userId: uuid('user_id').notNull(),
    timezone: text('timezone').notNull().default('Asia/Dubai'),
    quietStart: time('quiet_start').notNull().default('20:00'),
    quietEnd: time('quiet_end').notNull().default('06:00'),
    digestEnabled: boolean('digest_enabled').notNull().default(false),
    digestLocalTime: time('digest_local_time').notNull().default('08:00'),
    digits: text('digits').notNull().default('latn'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    primaryKey({
      name: 'notification_user_settings_pk',
      columns: [table.tenantId, table.userId],
    }),
    check('notification_user_settings_digits_valid', inList(table.digits, ['latn', 'arab'])),
    foreignKey({
      name: 'notification_user_settings_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('cascade'),
    tenantPolicy(table),
    pgPolicy('recipient_only', {
      as: 'restrictive',
      for: 'select',
      to: pmApp,
      using: isRecipient(table.userId),
    }),
    pgPolicy('recipient_only_insert', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      withCheck: isRecipient(table.userId),
    }),
    pgPolicy('recipient_only_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: isRecipient(table.userId),
      withCheck: isRecipient(table.userId),
    }),
  ],
).enableRLS();
