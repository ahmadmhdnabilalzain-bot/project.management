import {
  ATTACHMENT_REFUSAL_REASONS,
  ATTACHMENT_STATUSES,
  type AttachmentRefusalReason,
  type AttachmentStatus,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtDefinerPolicy, grtWritePolicies } from '../../grants/grt-table.js';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

/**
 * Lifecycle of an attachment (ADR-0007). The allowed transitions live in
 * `modules/attachments/attachment-status.ts`; the CHECK below only guards the value set.
 */
export {
  ATTACHMENT_REFUSAL_REASONS,
  ATTACHMENT_STATUSES,
  type AttachmentRefusalReason,
  type AttachmentStatus,
};

const refusalList = sql.raw(ATTACHMENT_REFUSAL_REASONS.map((reason) => `'${reason}'`).join(', '));

const statusList = sql.raw(ATTACHMENT_STATUSES.map((status) => `'${status}'`).join(', '));

/** The database role of the abandoned-upload sweeper (`infra/docker/postgres/init/01-roles.sql`). */
export const ATTACHMENT_SWEEPER_ROLE = 'pm_attachment_sweeper';

/**
 * Metadata for one file attached to a record of a module (L-016). Class WSH (ADR-0005
 * Amendment 2): visible within one project of one tenant, through the `tenant_project_scope`
 * policy. Files on records of the GRT, CON and PRV classes live in sibling tables, never here
 * (one class per table).
 *
 * The bytes live in object storage under `storage_key`. `record_type` and `record_id` are
 * polymorphic on purpose and carry no foreign key: the module that registered the record type
 * decides whether the record exists and whether the caller may read it.
 */
export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    /** The user who requested the upload; the composite foreign key below keeps them in the same tenant. */
    uploadedBy: uuid('uploaded_by').notNull(),
    originalFilename: text('original_filename').notNull(),
    declaredContentType: text('declared_content_type').notNull(),
    /** Declared at request time; equals the stored object's size once the upload is confirmed. */
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    status: text('status').$type<AttachmentStatus>().notNull().default('pending_upload'),
    /** While in the future, one upload completion or the orphan sweep holds this pending row. */
    completionLeaseUntil: timestamp('completion_lease_until', { withTimezone: true }),
    /** Random and tenant-prefixed, never a filename or a content hash (D-16). */
    storageKey: text('storage_key').notNull(),
    /** Lower-case hex of the stored bytes, set once when they are confirmed (older files: none). */
    sha256: text('sha256'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Optimistic-concurrency counter, incremented by every update. */
    rowVersion: integer('row_version').notNull().default(1),
    /** Scan runs so far; bounded by `ATTACHMENT_SCAN_MAX_ATTEMPTS` so a failing scanner cannot loop forever. */
    scanAttempts: integer('scan_attempts').notNull().default(0),
    /** When the last scan finished with a verdict (clean or infected). */
    scannedAt: timestamp('scanned_at', { withTimezone: true }),
    refusalReason: text('refusal_reason').$type<AttachmentRefusalReason>(),
    /** When the object of an infected or refused file was removed from storage. */
    objectRemovedAt: timestamp('object_removed_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'attachments_uploader_fk',
      columns: [table.tenantId, table.uploadedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attachments_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    index('attachments_tenant_id_idx').on(table.tenantId),
    index('attachments_project_idx').on(table.tenantId, table.projectId, table.status),
    index('attachments_pending_age_idx')
      .on(table.createdAt)
      .where(sql`${table.status} = 'pending_upload'`),
    index('attachments_record_idx').on(table.tenantId, table.recordType, table.recordId),
    uniqueIndex('attachments_storage_key_uq').on(table.storageKey),
    check('attachments_sha256_format', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check('attachments_status_valid', sql`${table.status} in (${statusList})`),
    check('attachments_record_type_format', sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`),
    check(
      'attachments_filename_length',
      sql`char_length(${table.originalFilename}) between 1 and 255`,
    ),
    check('attachments_size_positive', sql`${table.sizeBytes} > 0`),
    check('attachments_row_version_positive', sql`${table.rowVersion} >= 1`),
    check('attachments_scan_attempts_nonnegative', sql`${table.scanAttempts} >= 0`),
    check(
      'attachments_refusal_valid',
      sql`${table.refusalReason} is null or (${table.refusalReason} in (${refusalList}) and ${table.status} in ('scan_failed', 'deleted'))`,
    ),
    // Class WSH: tenant and project from the transaction, one permissive policy, no OR.
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    // The sweeper reaches abandoned uploads of every tenant, and nothing else: it may read pending
    // rows and may only move them to `deleted` (its column grants cover status and bookkeeping).
    // `deleted` must be visible too: PostgreSQL checks the NEW row of an UPDATE against the SELECT
    // policy, so a sweeper that cannot see `deleted` rows could never move a row there.
    pgPolicy('sweeper_select', {
      for: 'select',
      to: ATTACHMENT_SWEEPER_ROLE,
      using: sql`${table.status} in ('pending_upload', 'deleted')`,
    }),
    pgPolicy('sweeper_update', {
      for: 'update',
      to: ATTACHMENT_SWEEPER_ROLE,
      using: sql`${table.status} = 'pending_upload'`,
      withCheck: sql`${table.status} = 'deleted'`,
    }),
  ],
).enableRLS();

export const ATTACHMENT_ORIGINS = ['uploaded', 'generated'] as const;
export type AttachmentOrigin = (typeof ATTACHMENT_ORIGINS)[number];

const originList = sql.raw(ATTACHMENT_ORIGINS.map((origin) => `'${origin}'`).join(', '));

/**
 * Files on records protected by grants (class GRT): the sibling of `attachments` (RULINGS section
 * 6). A row belongs to one parent record, and a company sees or adds it only while it holds a
 * grant on that **parent**. The migration adds the guard trigger (what never changes, how the
 * status moves, who may insert a generated file) and `pm_grants.attachment_status_of_key`.
 */
export const grtAttachments = pgTable(
  'grt_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    uploadedBy: uuid('uploaded_by').notNull(),
    /** The company that added the file, from the bound party. Only it changes the row. */
    uploadedOrgId: uuid('uploaded_org_id').notNull(),
    origin: text('origin').$type<AttachmentOrigin>().notNull().default('uploaded'),
    originalFilename: text('original_filename').notNull(),
    declaredContentType: text('declared_content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    status: text('status').$type<AttachmentStatus>().notNull().default('pending_upload'),
    completionLeaseUntil: timestamp('completion_lease_until', { withTimezone: true }),
    storageKey: text('storage_key').notNull(),
    /** Lower-case hex of the stored bytes, set once when they are confirmed. */
    sha256: text('sha256'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
    scanAttempts: integer('scan_attempts').notNull().default(0),
    scannedAt: timestamp('scanned_at', { withTimezone: true }),
    refusalReason: text('refusal_reason').$type<AttachmentRefusalReason>(),
    /** When the object of an infected or refused file was removed from storage. */
    objectRemovedAt: timestamp('object_removed_at', { withTimezone: true }),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    const granted = sql`${scope} and exists (
      select 1 from record_party_grant g
      where g.tenant_id = ${table.tenantId}
        and g.project_id = ${table.projectId}
        and g.record_type = ${table.recordType}
        and g.record_id = ${table.recordId}
        and g.org_id = ${currentPartyOrgId}
    )`;
    return [
      foreignKey({
        name: 'grt_attachments_uploader_fk',
        columns: [table.tenantId, table.uploadedBy],
        foreignColumns: [users.tenantId, users.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'grt_attachments_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      index('grt_attachments_project_idx').on(table.tenantId, table.projectId, table.status),
      index('grt_attachments_pending_age_idx')
        .on(table.createdAt)
        .where(sql`${table.status} = 'pending_upload'`),
      index('grt_attachments_record_idx').on(table.tenantId, table.recordType, table.recordId),
      uniqueIndex('grt_attachments_storage_key_uq').on(table.storageKey),
      check('grt_attachments_status_valid', sql`${table.status} in (${statusList})`),
      check('grt_attachments_origin_valid', sql`${table.origin} in (${originList})`),
      check(
        'grt_attachments_record_type_format',
        sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
      ),
      check(
        'grt_attachments_filename_length',
        sql`char_length(${table.originalFilename}) between 1 and 255`,
      ),
      check('grt_attachments_sha256_format', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
      // Everything past a confirmed upload has a hash: a stamp binds the file by it.
      // The orphan sweep knows a protected object by this mark when it cannot read the row.
      check('grt_attachments_key_marked', sql`${table.storageKey} ~ '/protected-[^/]+$'`),
      check(
        'grt_attachments_confirmed_has_sha256',
        sql`${table.status} not in ('quarantined', 'clean', 'infected', 'scan_failed') or ${table.sha256} is not null`,
      ),
      check('grt_attachments_size_positive', sql`${table.sizeBytes} > 0`),
      check('grt_attachments_row_version_positive', sql`${table.rowVersion} >= 1`),
      check('grt_attachments_scan_attempts_nonnegative', sql`${table.scanAttempts} >= 0`),
      check(
        'grt_attachments_refusal_valid',
        sql`${table.refusalReason} is null or (${table.refusalReason} in (${refusalList}) and ${table.status} in ('scan_failed', 'deleted'))`,
      ),
      pgPolicy('tenant_project_scope', {
        as: 'permissive',
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      // The class policy. The record type is a column, so a file takes its parent's grant.
      pgPolicy('grt_record_grant', {
        as: 'restrictive',
        for: 'all',
        to: 'pm_app',
        using: granted,
        withCheck: sql`${granted} and ${table.uploadedOrgId} = ${currentPartyOrgId}`,
      }),
      ...grtWritePolicies(),
      pgPolicy('sweeper_select', {
        for: 'select',
        to: ATTACHMENT_SWEEPER_ROLE,
        using: sql`${table.status} in ('pending_upload', 'deleted')`,
      }),
      pgPolicy('sweeper_update', {
        for: 'update',
        to: ATTACHMENT_SWEEPER_ROLE,
        using: sql`${table.status} = 'pending_upload'`,
        withCheck: sql`${table.status} = 'deleted'`,
      }),
      // For `pm_grants.attachment_status_of_key` only, which returns one status and no row.
      grtDefinerPolicy(table),
    ];
  },
).enableRLS();
