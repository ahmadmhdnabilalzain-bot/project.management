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
import { currentTenantId } from './current-tenant.js';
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
  'rejected',
  'deleted',
] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];

const statusList = sql.raw(ATTACHMENT_STATUSES.map((status) => `'${status}'`).join(', '));

/**
 * Metadata for one file attached to a record of any module (L-016). The bytes live in object
 * storage under `storage_key`. `record_type` and `record_id` are polymorphic on purpose and
 * carry no foreign key: the owning module's policy decides whether the record exists and is visible.
 */
export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    /** The user who requested the upload; the composite foreign key below keeps them in the same tenant. */
    uploadedBy: uuid('uploaded_by').notNull(),
    originalFilename: text('original_filename').notNull(),
    declaredContentType: text('declared_content_type').notNull(),
    /** Declared at request time; equals the stored object's size once the upload is confirmed. */
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    status: text('status').$type<AttachmentStatus>().notNull().default('pending_upload'),
    /** `t/<tenant_id>/<stage>/<uuid>`: random, tenant-prefixed, never a filename or a content hash (D-16). */
    /** While in the future, one upload completion or the orphan sweep holds this pending row. */
    completionLeaseUntil: timestamp('completion_lease_until', { withTimezone: true }),
    storageKey: text('storage_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Optimistic-concurrency counter, incremented by every update. */
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    foreignKey({
      name: 'attachments_uploader_fk',
      columns: [table.tenantId, table.uploadedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    index('attachments_tenant_id_idx').on(table.tenantId),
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
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();
