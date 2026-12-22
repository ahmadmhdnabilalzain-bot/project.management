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
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

/**
 * Lifecycle of an attachment (ADR-0007). The allowed transitions live in
 * `modules/attachments/attachment-status.ts`; the CHECK below only guards the value set.
 */
export const ATTACHMENT_STATUSES = [
  'pending_upload',
  'quarantined',
  'clean',
  'infected',
  'scan_failed',
  'rejected',
  'deleted',
] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];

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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Optimistic-concurrency counter, incremented by every update. */
    rowVersion: integer('row_version').notNull().default(1),
    /** Scan runs so far; bounded by `ATTACHMENT_SCAN_MAX_ATTEMPTS` so a failing scanner cannot loop forever. */
    scanAttempts: integer('scan_attempts').notNull().default(0),
    /** When the last scan finished with a verdict (clean or infected). */
    scannedAt: timestamp('scanned_at', { withTimezone: true }),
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
    check('attachments_status_valid', sql`${table.status} in (${statusList})`),
    check('attachments_record_type_format', sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`),
    check(
      'attachments_filename_length',
      sql`char_length(${table.originalFilename}) between 1 and 255`,
    ),
    check('attachments_size_positive', sql`${table.sizeBytes} > 0`),
    check('attachments_row_version_positive', sql`${table.rowVersion} >= 1`),
    check('attachments_scan_attempts_nonnegative', sql`${table.scanAttempts} >= 0`),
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
