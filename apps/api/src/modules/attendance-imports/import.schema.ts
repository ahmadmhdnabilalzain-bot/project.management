import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  uniqueIndex,
  bigint,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { attendanceDevices } from '../../platform/database/schema/attendance-devices.js';
import { inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { users } from '../../platform/database/schema/users.js';
import type { ColumnMapping } from './device-file.js';
import { IMPORT_STATUSES } from './vocabulary.js';

const pmGrantDefiner = pgRole('pm_grant_definer').existing();

/** Private to the company that owns the device (RULINGS: class PRV). */
const privateToOwner = (
  ownerOrgId: Parameters<typeof sql>[1],
  tenantId: unknown,
  projectId: unknown,
) => {
  const scope = sql`${tenantId} = ${currentTenantId} and ${projectId} = ${currentProjectId}`;
  const own = sql`${ownerOrgId} = ${currentPartyOrgId}`;
  return [
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: own,
      withCheck: own,
    }),
  ];
};

const deviceKey = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  deviceId: uuid('device_id').notNull(),
  /** The company that owns the device. */
  ownerOrgId: uuid('owner_org_id').notNull(),
});

/** How the columns of a terminal's file are read. A change is a new row: an import names its own. */
export const attendanceColumnMappings = pgTable(
  'attendance_column_mapping',
  {
    ...deviceKey(),
    mapping: jsonb('mapping').$type<ColumnMapping>().notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'attendance_column_mapping_device_fk',
      columns: [table.tenantId, table.projectId, table.deviceId],
      foreignColumns: [
        attendanceDevices.tenantId,
        attendanceDevices.projectId,
        attendanceDevices.id,
      ],
    }).onDelete('restrict'),
    unique('attendance_column_mapping_device_uq').on(
      table.tenantId,
      table.projectId,
      table.deviceId,
      table.id,
    ),
    index('attendance_column_mapping_latest_idx').on(
      table.tenantId,
      table.deviceId,
      table.createdAt,
    ),
    ...privateToOwner(table.ownerOrgId, table.tenantId, table.projectId),
  ],
).enableRLS();

/** The terminal's own id of a person, and the worker it stands for. No name is held. */
export const attendanceDeviceWorkerMap = pgTable(
  'attendance_device_worker_map',
  {
    ...deviceKey(),
    externalPersonId: text('external_person_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    mappedBy: uuid('mapped_by').notNull(),
    mappedAt: timestamp('mapped_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'attendance_device_worker_map_device_fk',
      columns: [table.tenantId, table.projectId, table.deviceId],
      foreignColumns: [
        attendanceDevices.tenantId,
        attendanceDevices.projectId,
        attendanceDevices.id,
      ],
    }).onDelete('restrict'),
    unique('attendance_device_worker_map_person_uq').on(
      table.tenantId,
      table.deviceId,
      table.externalPersonId,
    ),
    ...privateToOwner(table.ownerOrgId, table.tenantId, table.projectId),
  ],
).enableRLS();

/**
 * One file taken in. The running role inserts it and never changes it: the decision of a second
 * person is written by `pm_grants.decide_attendance_import`, and the check below holds whoever
 * writes.
 */
export const attendanceImports = pgTable(
  'attendance_import',
  {
    ...deviceKey(),
    columnMappingId: uuid('column_mapping_id').notNull(),
    /** SHA-256 of the file: the same file is taken once for a device. */
    fileHash: text('file_hash').notNull(),
    rowCount: integer('row_count').notNull(),
    /** Rows whose person neither the map nor the roster knew when the file was taken. */
    unknownPeople: integer('unknown_people').notNull(),
    uploadedBy: uuid('uploaded_by').notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
    status: text('status').notNull().default('pending_cosign'),
    cosignedBy: uuid('cosigned_by'),
    cosignedAt: timestamp('cosigned_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'attendance_import_mapping_fk',
      columns: [table.tenantId, table.projectId, table.deviceId, table.columnMappingId],
      foreignColumns: [
        attendanceColumnMappings.tenantId,
        attendanceColumnMappings.projectId,
        attendanceColumnMappings.deviceId,
        attendanceColumnMappings.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attendance_import_uploader_fk',
      columns: [table.tenantId, table.uploadedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    // The same file once for a device. A refused file was not imported: it may come again.
    uniqueIndex('attendance_import_file_uq')
      .on(table.tenantId, table.deviceId, table.fileHash)
      .where(sql`${table.status} <> 'rejected'`),
    unique('attendance_import_device_uq').on(
      table.tenantId,
      table.projectId,
      table.deviceId,
      table.id,
    ),
    index('attendance_import_queue_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.uploadedAt,
      table.id,
    ),
    check('attendance_import_status_valid', inList(table.status, IMPORT_STATUSES)),
    check('attendance_import_file_hash_valid', sql`${table.fileHash} ~ '^[0-9a-f]{64}$'`),
    check('attendance_import_rows_positive', sql`${table.rowCount} >= 1`),
    check(
      'attendance_import_decided_together',
      sql`case when ${table.status} = 'pending_cosign' then num_nonnulls(${table.cosignedBy}, ${table.cosignedAt}) = 0 else num_nulls(${table.cosignedBy}, ${table.cosignedAt}) = 0 end`,
    ),
    check(
      'attendance_import_second_person',
      sql`${table.cosignedBy} is distinct from ${table.uploadedBy}`,
    ),
    ...privateToOwner(table.ownerOrgId, table.tenantId, table.projectId),
    pgPolicy('attendance_definer_read', {
      for: 'select',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    pgPolicy('attendance_definer_decide', {
      for: 'update',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

/**
 * The record numbers a file has claimed for a device: each is taken once, until the file is
 * refused. `rowNo` is the platform's own number; the inbox carries it **negated**, so an imported
 * row never takes, or stands in for, a number of the counter the device itself signs.
 */
export const attendanceImportRecords = pgTable(
  'attendance_import_record',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    importId: uuid('import_id').notNull(),
    recordNumber: bigint('record_number', { mode: 'number' }).notNull(),
    rowNo: bigint('row_no', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
  },
  (table) => [
    primaryKey({
      name: 'attendance_import_record_pk',
      columns: [table.tenantId, table.deviceId, table.recordNumber],
    }),
    foreignKey({
      name: 'attendance_import_record_import_fk',
      columns: [table.tenantId, table.projectId, table.deviceId, table.importId],
      foreignColumns: [
        attendanceImports.tenantId,
        attendanceImports.projectId,
        attendanceImports.deviceId,
        attendanceImports.id,
      ],
    }).onDelete('restrict'),
    index('attendance_import_record_import_idx').on(table.tenantId, table.importId),
    ...privateToOwner(table.ownerOrgId, table.tenantId, table.projectId),
    pgPolicy('attendance_definer_read', {
      for: 'select',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    pgPolicy('attendance_definer_release', {
      for: 'delete',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
