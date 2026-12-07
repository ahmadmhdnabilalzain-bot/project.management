import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from './current-tenant.js';
import { inList, tenantIdColumn } from './common.js';
import { locationNodes } from './project-structure.js';
import { organisations } from './organisations.js';
import { projects } from './projects.js';
import { users } from './users.js';

/**
 * Device attendance, slice 1 (ADR-0010 D1, leader ruling L-053): the device registry, the
 * device credential and the signed-ingest inbox. All three are table class WSH (project-wide
 * within the host tenant; no amounts, no personal data beyond an opaque worker reference).
 *
 * Policy shape (RULINGS section 2): one PERMISSIVE policy per command, explicitly `TO pm_app`,
 * with the tenant predicate. The project predicate of class WSH joins when the request
 * context sets `app.project_id`; until then the composite foreign keys tie every row to a
 * project of the same tenant.
 */
const pmApp = pgRole('pm_app').existing();

export const DEVICE_KINDS = ['kiosk', 'biometric', 'face', 'card', 'turnstile', 'gateway'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/** Kinds that can never skip two-person activation (ADR-0010 D1). */
export const TWO_PERSON_KINDS: readonly DeviceKind[] = ['kiosk', 'biometric', 'face', 'turnstile'];

export const DEVICE_STATUSES = ['pending', 'active', 'suspended', 'revoked'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

/** Closed reason codes: no free text on a device record (identifiers and codes only). */
export const DEVICE_REASONS = [
  'lost',
  'stolen',
  'compromised',
  'decommissioned',
  'faulty',
  'investigation',
  'other',
] as const;
export type DeviceReason = (typeof DEVICE_REASONS)[number];

export const ATTENDANCE_DIRECTIONS = ['in', 'out'] as const;
export const VERIFICATION_METHODS = ['device_verified', 'card', 'qr', 'manual'] as const;

/** Opaque worker reference as a device reports it: never a name, never an identity document number. */
export const WORKER_REF_REGEX = '^[A-Za-z0-9._:-]{1,64}$';

/** `bytea` as a Node `Buffer`. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const attendanceDevices = pgTable(
  'attendance_devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    locationId: uuid('location_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('pending'),
    /** Display name, for example "Gate 2 turnstile". Plain text, 1 to 80 characters. */
    name: text('name').notNull(),
    /** The organisation that runs the device (usually the main contractor running the gate). */
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** Client-chosen id of the enrol request: makes enrolment idempotent per tenant (conventions §4.5). */
    clientId: uuid('client_id').notNull(),
    /** SHA-256 of the enrol request: a repeated `clientId` with another body is refused. */
    enrolFingerprint: text('enrol_fingerprint').notNull(),
    enrolledBy: uuid('enrolled_by').notNull(),
    approvedBy: uuid('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    suspendedBy: uuid('suspended_by'),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    suspendReason: text('suspend_reason'),
    revokedBy: uuid('revoked_by'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
    /** Optimistic concurrency (spec 01 R-5): the client sends it in `If-Match`. */
    rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('attendance_devices_tenant_id_id_uq').on(table.tenantId, table.id),
    // Target of the project-matching foreign keys of the credential and the ingest inbox.
    unique('attendance_devices_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('attendance_devices_tenant_client_id_uq').on(table.tenantId, table.clientId),
    foreignKey({
      name: 'attendance_devices_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attendance_devices_location_fk',
      columns: [table.tenantId, table.projectId, table.locationId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attendance_devices_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attendance_devices_enrolled_by_fk',
      columns: [table.tenantId, table.enrolledBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attendance_devices_approved_by_fk',
      columns: [table.tenantId, table.approvedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    index('attendance_devices_project_list_idx').on(
      table.tenantId,
      table.projectId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index('attendance_devices_location_idx').on(table.tenantId, table.projectId, table.locationId),
    index('attendance_devices_owner_org_idx').on(table.tenantId, table.ownerOrgId),
    index('attendance_devices_enrolled_by_idx').on(table.tenantId, table.enrolledBy),
    index('attendance_devices_approved_by_idx')
      .on(table.tenantId, table.approvedBy)
      .where(sql`${table.approvedBy} is not null`),
    check('attendance_devices_kind_valid', inList(table.kind, DEVICE_KINDS)),
    check('attendance_devices_status_valid', inList(table.status, DEVICE_STATUSES)),
    check(
      'attendance_devices_name_valid',
      sql`length(btrim(${table.name})) between 1 and 80 and ${table.name} !~ '[[:cntrl:]]'`,
    ),
    check(
      'attendance_devices_suspend_reason_valid',
      sql`${table.suspendReason} is null or ${inList(table.suspendReason, DEVICE_REASONS)}`,
    ),
    check(
      'attendance_devices_revoke_reason_valid',
      sql`${table.revokeReason} is null or ${inList(table.revokeReason, DEVICE_REASONS)}`,
    ),
    // Two-person activation, enforced by the database as well as the service (ADR-0010 D1).
    check(
      'attendance_devices_approver_not_enroller',
      sql`${table.approvedBy} is null or ${table.approvedBy} <> ${table.enrolledBy}`,
    ),
    check(
      'attendance_devices_approval_pair',
      sql`(${table.approvedBy} is null) = (${table.approvedAt} is null)`,
    ),
    // A device that is active or suspended was approved. Pending never was. Revoked may be either.
    check(
      'attendance_devices_approved_when_active',
      sql`${table.status} = 'revoked' or ((${table.status} = 'pending') = (${table.approvedBy} is null))`,
    ),
    check(
      'attendance_devices_suspension_pair',
      sql`(${table.suspendedBy} is null) = (${table.suspendedAt} is null)`,
    ),
    check(
      'attendance_devices_revocation_matches_status',
      sql`(${table.status} = 'revoked') = (${table.revokedAt} is not null) and (${table.revokedBy} is null) = (${table.revokedAt} is null)`,
    ),
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const CREDENTIAL_STATES = ['active', 'revoked'] as const;

/**
 * The device's HMAC secret, sealed at rest with AES-256-GCM (ADR-0010 D1: an HMAC cannot be
 * verified from a hash, so the secret is encrypted, never stored in the clear and never hashed).
 * The plaintext is shown once, at enrolment. One active credential per device.
 */
export const attendanceDeviceCredentials = pgTable(
  'attendance_device_credentials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    /** `iv (12) || tag (16) || ciphertext (32)`. */
    sealedSecret: bytea('sealed_secret').notNull(),
    sealingKeyId: text('sealing_key_id').notNull(),
    state: text('state').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    unique('attendance_device_credentials_tenant_id_id_uq').on(table.tenantId, table.id),
    foreignKey({
      name: 'attendance_device_credentials_device_fk',
      columns: [table.tenantId, table.projectId, table.deviceId],
      foreignColumns: [
        attendanceDevices.tenantId,
        attendanceDevices.projectId,
        attendanceDevices.id,
      ],
    }).onDelete('restrict'),
    uniqueIndex('attendance_device_credentials_one_active_uq')
      .on(table.tenantId, table.deviceId)
      .where(sql`${table.state} = 'active'`),
    index('attendance_device_credentials_project_idx').on(
      table.tenantId,
      table.projectId,
      table.deviceId,
    ),
    check('attendance_device_credentials_state_valid', inList(table.state, CREDENTIAL_STATES)),
    check(
      'attendance_device_credentials_sealed_length',
      sql`octet_length(${table.sealedSecret}) = 60`,
    ),
    check(
      'attendance_device_credentials_revoked_matches_state',
      sql`(${table.state} = 'revoked') = (${table.revokedAt} is not null)`,
    ),
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

/**
 * Raw signed events from devices, as received (slice 1 stores and de-duplicates them; the events
 * projection with grants, the worker deployment check and muster come in slice 2). Written only
 * by the ingest path. There is deliberately NO read policy and no SELECT grant for `pm_app`:
 * nothing in the request path can read this inbox back.
 *
 * No biometric template, image or raw sample is ever accepted: the ingest schema rejects unknown
 * properties and the columns below are all there is (ADR-0010 D3, leader ruling L-053).
 */
export const attendanceIngest = pgTable(
  'attendance_ingest',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    /** The device's own monotonic counter. With the device id it makes ingest idempotent. */
    deviceSeq: bigint('device_seq', { mode: 'number' }).notNull(),
    workerRef: text('worker_ref').notNull(),
    deviceTime: timestamp('device_time', { withTimezone: true }).notNull(),
    /** Server receive time: the authoritative clock. */
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    direction: text('direction').notNull(),
    verificationMethod: text('verification_method').notNull(),
    /** `device_time - received_at` in whole seconds. Kept as is: skew is flagged, never corrected. */
    skewSeconds: integer('skew_seconds').notNull(),
    skewFlagged: boolean('skew_flagged').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'attendance_ingest_pk',
      columns: [table.tenantId, table.deviceId, table.deviceSeq],
    }),
    foreignKey({
      name: 'attendance_ingest_device_fk',
      columns: [table.tenantId, table.projectId, table.deviceId],
      foreignColumns: [
        attendanceDevices.tenantId,
        attendanceDevices.projectId,
        attendanceDevices.id,
      ],
    }).onDelete('restrict'),
    index('attendance_ingest_project_received_idx').on(
      table.tenantId,
      table.projectId,
      table.receivedAt,
    ),
    check('attendance_ingest_seq_positive', sql`${table.deviceSeq} >= 1`),
    check('attendance_ingest_direction_valid', inList(table.direction, ATTENDANCE_DIRECTIONS)),
    check('attendance_ingest_method_valid', inList(table.verificationMethod, VERIFICATION_METHODS)),
    check(
      'attendance_ingest_worker_ref_valid',
      sql`${table.workerRef} ~ ${sql.raw(`'${WORKER_REF_REGEX}'`)}`,
    ),
    pgPolicy('tenant_project_insert', {
      as: 'permissive',
      for: 'insert',
      to: pmApp,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();
