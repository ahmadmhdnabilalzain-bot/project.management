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
import {
  ATTACHMENT_REFUSAL_REASONS,
  ATTACHMENT_STATUSES,
  ATTACHMENT_SWEEPER_ROLE,
  type AttachmentRefusalReason,
  type AttachmentStatus,
} from './attachments.js';
import { currentPartyOrgId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

const refusalList = sql.raw(ATTACHMENT_REFUSAL_REASONS.map((reason) => `'${reason}'`).join(', '));

const statusList = sql.raw(ATTACHMENT_STATUSES.map((status) => `'${status}'`).join(', '));

/**
 * Files on records one company keeps to itself (class PRV, RULINGS section 6): the sibling of
 * `attachments` for records with no project line, such as a person's documents. Only the company
 * in `owner_org_id` reads or writes a row, whatever project it is working on.
 *
 * The migration adds the guard trigger: what never changes, how the status moves, and that the
 * parent record is one the writer sees and owns. A new record type is added there.
 */
export const prvAttachments = pgTable(
  'prv_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    ownerOrgId: uuid('owner_org_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    uploadedBy: uuid('uploaded_by').notNull(),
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
    objectRemovedAt: timestamp('object_removed_at', { withTimezone: true }),
  },
  (table) => {
    const owned = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
    return [
      foreignKey({
        name: 'prv_attachments_owner_fk',
        columns: [table.tenantId, table.ownerOrgId],
        foreignColumns: [organisations.tenantId, organisations.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'prv_attachments_uploader_fk',
        columns: [table.tenantId, table.uploadedBy],
        foreignColumns: [users.tenantId, users.id],
      }).onDelete('restrict'),
      index('prv_attachments_record_idx').on(
        table.tenantId,
        table.ownerOrgId,
        table.recordType,
        table.recordId,
      ),
      index('prv_attachments_pending_age_idx')
        .on(table.createdAt)
        .where(sql`${table.status} = 'pending_upload'`),
      uniqueIndex('prv_attachments_storage_key_uq').on(table.storageKey),
      check('prv_attachments_status_valid', sql`${table.status} in (${statusList})`),
      check(
        'prv_attachments_record_type_format',
        sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
      ),
      check(
        'prv_attachments_filename_length',
        sql`char_length(${table.originalFilename}) between 1 and 255`,
      ),
      check('prv_attachments_size_positive', sql`${table.sizeBytes} > 0`),
      check('prv_attachments_row_version_positive', sql`${table.rowVersion} >= 1`),
      check('prv_attachments_scan_attempts_nonnegative', sql`${table.scanAttempts} >= 0`),
      check('prv_attachments_sha256_format', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
      check(
        'prv_attachments_confirmed_has_sha256',
        sql`${table.status} not in ('quarantined', 'clean', 'infected', 'scan_failed') or ${table.sha256} is not null`,
      ),
      check(
        'prv_attachments_refusal_valid',
        sql`${table.refusalReason} is null or (${table.refusalReason} in (${refusalList}) and ${table.status} in ('scan_failed', 'deleted'))`,
      ),
      pgPolicy('tenant_isolation', {
        as: 'permissive',
        for: 'all',
        to: 'pm_app',
        using: sql`${table.tenantId} = ${currentTenantId}`,
        withCheck: sql`${table.tenantId} = ${currentTenantId}`,
      }),
      pgPolicy('prv_owner_org', {
        as: 'restrictive',
        for: 'all',
        to: 'pm_app',
        using: owned,
        withCheck: owned,
      }),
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
    ];
  },
).enableRLS();
