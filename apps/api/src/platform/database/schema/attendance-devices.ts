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
import { currentProjectId } from './current-scope.js';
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
 * Policy shape (RULINGS section 2, ADR-0005 Amendment 2): the one PERMISSIVE `tenant_project_scope`
 * policy, explicitly `TO pm_app`, on tenant AND project (`app.tenant_id`, `app.project_id`, bound by
 * `Database.withScope`), so a request with no project sees no row.
 */
const pmApp = pgRole('pm_app').existing();
/** Owns the function that makes attendance events from the inbox. It reads ids, never a name. */
const pmGrantDefiner = pgRole('pm_grant_definer').existing();

export const DEVICE_KINDS = [
  'kiosk',
  'biometric',
  'face',
  'card_reader',
  'turnstile',
  'gateway',
] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/** Kinds that can never skip two-person activation (ADR-0010 D1). */
export const TWO_PERSON_KINDS: readonly DeviceKind[] = ['kiosk', 'biometric', 'face', 'turnstile'];

/** Attended: a person runs the device. Unattended: it stands alone at a gate (design 06 section 2.4). */
export const DEVICE_MODES = ['unattended', 'attended'] as const;
export type DeviceMode = (typeof DEVICE_MODES)[number];

/**
 * How a device proves itself. Slice 1 verifies `vendor_hmac` and `managed` (a per-device HMAC
 * secret). `managed_web` (a browser key) and `vendor_pull` (the platform polls the vendor) are
 * registered but cannot ingest until the slices that build them.
 */
export const CREDENTIAL_CLASSES = ['managed_web', 'managed', 'vendor_hmac', 'vendor_pull'] as const;
export type CredentialClass = (typeof CREDENTIAL_CLASSES)[number];
export const HMAC_CREDENTIAL_CLASSES: readonly CredentialClass[] = ['managed', 'vendor_hmac'];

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

/**
 * No attendance happens before this year. An earlier device time is a broken clock, and an earlier
 * day in a query is not a day: PostgreSQL has no year 0.
 */
export const EARLIEST_ATTENDANCE_YEAR = 2000;

/** Why the platform refused a scan and kept it beside the inbox. */
export const REJECTED_SCAN_CODES = ['SEQUENCE_REUSED', 'DEVICE_TIME_UNREPRESENTABLE'] as const;
export type RejectedScanCode = (typeof REJECTED_SCAN_CODES)[number];

/** A device time as sent: the ingest schema's shape, whether or not the date exists. */
export const DEVICE_TIME_AS_SENT_REGEX =
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,3})?Z$';

export const ATTENDANCE_DIRECTIONS = ['in', 'out'] as const;
export const LIST_STATES = ['fresh', 'stale'] as const;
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
    mode: text('mode').notNull().default('unattended'),
    credentialClass: text('credential_class').notNull().default('vendor_hmac'),
    /** Highest `device_seq` accepted so far, for gap detection. Moved only under the device row lock. */
    lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
    /** True only for demo devices the simulator drives. */
    isSimulated: boolean('is_simulated').notNull().default(false),
    /** Display name, for example "Gate 2 turnstile". Plain text, 1 to 80 characters. */
    name: text('name').notNull(),
    /** The organisation that runs the device (usually the main contractor running the gate). */
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** Client-chosen id of the enrol request: makes enrolment idempotent per tenant (conventions §4.5). */
    clientId: uuid('client_id').notNull(),
    /** SHA-256 of the enrol request: a repeated `clientId` with another body is refused. */
    enrolFingerprint: text('enrol_fingerprint').notNull(),
    enrolledBy: uuid('enrolled_by').notNull(),
    /**
     * The company the enrolling person acted for. A trigger fills it from the transaction,
     * whatever the statement says. It stands in for a record-only owner when its events are
     * granted. Null for devices enrolled before M10-2a.
     */
    enrolledByOrgId: uuid('enrolled_by_org_id'),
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
    foreignKey({
      name: 'attendance_devices_enrolled_by_org_fk',
      columns: [table.tenantId, table.enrolledByOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    index('attendance_devices_enrolled_by_org_idx').on(table.tenantId, table.enrolledByOrgId),
    index('attendance_devices_approved_by_idx')
      .on(table.tenantId, table.approvedBy)
      .where(sql`${table.approvedBy} is not null`),
    check('attendance_devices_kind_valid', inList(table.kind, DEVICE_KINDS)),
    check('attendance_devices_status_valid', inList(table.status, DEVICE_STATUSES)),
    check('attendance_devices_mode_valid', inList(table.mode, DEVICE_MODES)),
    check(
      'attendance_devices_credential_class_valid',
      inList(table.credentialClass, CREDENTIAL_CLASSES),
    ),
    check('attendance_devices_last_seq_valid', sql`${table.lastSeq} >= 0`),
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
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    pgPolicy('attendance_definer_read', {
      for: 'select',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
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
    /** SHA-256 of the one-time enrolment code and its expiry (design 06 section 3.1). Never the code. */
    enrolmentCodeHash: bytea('enrolment_code_hash'),
    enrolmentCodeExpiresAt: timestamp('enrolment_code_expires_at', { withTimezone: true }),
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
      'attendance_device_credentials_enrolment_code_valid',
      sql`(${table.enrolmentCodeHash} is null) = (${table.enrolmentCodeExpiresAt} is null) and (${table.enrolmentCodeHash} is null or octet_length(${table.enrolmentCodeHash}) = 32)`,
    ),
    check(
      'attendance_device_credentials_revoked_matches_state',
      sql`(${table.state} = 'revoked') = (${table.revokedAt} is not null)`,
    ),
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

/**
 * Raw signed events from devices, as received (slice 1 stores and de-duplicates them; the events
 * projection with grants, the worker deployment check and muster come in slice 2). Written only
 * by the ingest path. `pm_app` can SELECT only the key columns and the keyed payload hash (to detect a
 * reused sequence number), never the event content: nothing in the request path can read events back.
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
    /** The batch this event arrived in (the device's own id for it). */
    batchId: uuid('batch_id').notNull(),
    /** SHA-256 of the event as received: a reused `device_seq` with another payload is refused. */
    payloadHash: bytea('payload_hash').notNull(),
    /** Whether the device's authorisation list was fresh when it captured the event (managed devices). */
    listState: text('list_state'),
    workerRef: text('worker_ref').notNull(),
    deviceTime: timestamp('device_time', { withTimezone: true }).notNull(),
    /** Server receive time: the authoritative clock. */
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    direction: text('direction').notNull(),
    verificationMethod: text('verification_method').notNull(),
    /** `device_time - received_at` in whole seconds. Kept as is: skew is flagged, never corrected. */
    skewSeconds: integer('skew_seconds').notNull(),
    skewFlagged: boolean('skew_flagged').notNull(),
    /** The event is later than the time its batch was sent (ADR-0010 A4, `TIME_AFTER_SEND`). */
    timeAfterSend: boolean('time_after_send').notNull().default(false),
    /** Sent through the quarantine route by a revoked device: stored, never trusted (design 06 section 3.3). */
    quarantined: boolean('quarantined').notNull().default(false),
    /** The device's employer had no active participation on the project: kept as evidence, flagged. */
    employerInactive: boolean('employer_inactive').notNull().default(false),
    /** The imported file this row came from; null for what a device sent itself. */
    importId: uuid('import_id'),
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
    index('attendance_ingest_import_idx')
      .on(table.tenantId, table.importId)
      .where(sql`${table.importId} is not null`),
    index('attendance_ingest_project_received_idx').on(
      table.tenantId,
      table.projectId,
      table.receivedAt,
    ),
    check('attendance_ingest_payload_hash_length', sql`octet_length(${table.payloadHash}) = 32`),
    check(
      'attendance_ingest_list_state_valid',
      sql`${table.listState} is null or ${inList(table.listState, LIST_STATES)}`,
    ),
    // The device's own counter is positive; a row of an imported file is negative, so neither can
    // take the other's place or close its gap.
    check(
      'attendance_ingest_seq_positive',
      sql`case when ${table.importId} is null then ${table.deviceSeq} >= 1 else ${table.deviceSeq} <= -1 end`,
    ),
    check('attendance_ingest_direction_valid', inList(table.direction, ATTENDANCE_DIRECTIONS)),
    check('attendance_ingest_method_valid', inList(table.verificationMethod, VERIFICATION_METHODS)),
    check(
      'attendance_ingest_worker_ref_valid',
      sql`${table.workerRef} ~ ${sql.raw(`'${WORKER_REF_REGEX}'`)}`,
    ),
    // The one scope policy, like every WSH table. `pm_app` holds INSERT and SELECT on four key and
    // hash columns only (to detect a reused sequence number), never on event content, so the
    // policy lets the platform write events and compare hashes, not read events back.
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    pgPolicy('attendance_definer_read', {
      for: 'select',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

/**
 * Scans the platform refused: a reused sequence number with other content, or a device time that
 * cannot be stored as written. Each is pay evidence, so one row per distinct payload is kept, up to
 * a bound per device. Same class, grants and row security as the inbox: `pm_app` inserts and reads
 * back the key and hash columns only.
 */
export const attendanceIngestRejected = pgTable(
  'attendance_ingest_rejected',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    deviceSeq: bigint('device_seq', { mode: 'number' }).notNull(),
    /** The keyed hash of the event as received, as in the inbox. */
    payloadHash: bytea('payload_hash').notNull(),
    rejectionCode: text('rejection_code').notNull(),
    workerRef: text('worker_ref').notNull(),
    /** Text, not a timestamp: the refused value may name a date that does not exist. */
    deviceTimeAsSent: text('device_time_as_sent').notNull(),
    direction: text('direction').notNull(),
    /** With the list state, what a later slice needs to make an event of the scan. */
    verificationMethod: text('verification_method').notNull(),
    listState: text('list_state'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'attendance_ingest_rejected_pk',
      columns: [table.tenantId, table.deviceId, table.deviceSeq, table.payloadHash],
    }),
    foreignKey({
      name: 'attendance_ingest_rejected_device_fk',
      columns: [table.tenantId, table.projectId, table.deviceId],
      foreignColumns: [
        attendanceDevices.tenantId,
        attendanceDevices.projectId,
        attendanceDevices.id,
      ],
    }).onDelete('restrict'),
    index('attendance_ingest_rejected_project_received_idx').on(
      table.tenantId,
      table.projectId,
      table.receivedAt,
    ),
    check(
      'attendance_ingest_rejected_payload_hash_length',
      sql`octet_length(${table.payloadHash}) = 32`,
    ),
    check('attendance_ingest_rejected_seq_positive', sql`${table.deviceSeq} >= 1`),
    check(
      'attendance_ingest_rejected_code_valid',
      inList(table.rejectionCode, REJECTED_SCAN_CODES),
    ),
    check(
      'attendance_ingest_rejected_worker_ref_valid',
      sql`${table.workerRef} ~ ${sql.raw(`'${WORKER_REF_REGEX}'`)}`,
    ),
    check(
      'attendance_ingest_rejected_device_time_valid',
      sql`${table.deviceTimeAsSent} ~ ${sql.raw(`'${DEVICE_TIME_AS_SENT_REGEX}'`)}`,
    ),
    check(
      'attendance_ingest_rejected_direction_valid',
      inList(table.direction, ATTENDANCE_DIRECTIONS),
    ),
    check(
      'attendance_ingest_rejected_method_valid',
      inList(table.verificationMethod, VERIFICATION_METHODS),
    ),
    check(
      'attendance_ingest_rejected_list_state_valid',
      sql`${table.listState} is null or ${inList(table.listState, LIST_STATES)}`,
    ),
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
