import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ATTENDANCE_DIRECTIONS,
  attendanceDevices,
  VERIFICATION_METHODS,
} from '../../platform/database/schema/attendance-devices.js';
import { inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { currentProjectId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { grtPolicies } from '../../platform/grants/grt-table.js';
import {
  ASSURANCE_LEVELS,
  NO_STAND_IN_REASONS,
  UNVERIFIED_REASONS,
  VERIFICATION_STATES,
} from './vocabulary.js';

const pmGrantDefiner = pgRole('pm_grant_definer').existing();

/**
 * One arrival or departure, made from one inbox row by `pm_grants.record_attendance_event` in the
 * ingest transaction. Append-only: no running role may insert, change or delete a row. It names no
 * person: `worker_ref` is what the device sent, and only the holder of the worker can read the
 * name (`docs/design/named-people-privacy.md`).
 */
export const attendanceEvents = pgTable(
  'attendance_event',
  {
    /** Starts with the device time (UUIDv7 layout), so that ids sort as the events do. */
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    deviceSeq: bigint('device_seq', { mode: 'number' }).notNull(),
    deviceOwnerOrgId: uuid('device_owner_org_id').notNull(),
    /** The company acting for the device when the event was made; null when nobody did. */
    actingOrgId: uuid('acting_org_id'),
    noStandInReason: text('no_stand_in_reason'),
    workerRef: text('worker_ref').notNull(),
    /** Null, with holder and employer, when the reference is nobody on this project. */
    workerId: uuid('worker_id'),
    holderOrgId: uuid('holder_org_id'),
    employerOrgId: uuid('employer_org_id'),
    direction: text('direction').notNull(),
    verificationMethod: text('verification_method').notNull(),
    assurance: text('assurance'),
    deviceTime: timestamp('device_time', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    skewSeconds: integer('skew_seconds').notNull(),
    verification: text('verification').notNull(),
    unverifiedReason: text('unverified_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('attendance_event_inbox_unique').on(table.tenantId, table.deviceId, table.deviceSeq),
    foreignKey({
      name: 'attendance_event_device_fk',
      columns: [table.tenantId, table.projectId, table.deviceId],
      foreignColumns: [
        attendanceDevices.tenantId,
        attendanceDevices.projectId,
        attendanceDevices.id,
      ],
    }).onDelete('restrict'),
    check('attendance_event_direction_valid', inList(table.direction, ATTENDANCE_DIRECTIONS)),
    check('attendance_event_method_valid', inList(table.verificationMethod, VERIFICATION_METHODS)),
    check('attendance_event_assurance_valid', inList(table.assurance, ASSURANCE_LEVELS)),
    check('attendance_event_verification_valid', inList(table.verification, VERIFICATION_STATES)),
    check('attendance_event_reason_valid', inList(table.unverifiedReason, UNVERIFIED_REASONS)),
    check(
      'attendance_event_reason_matches_state',
      sql`(${table.verification} = 'verified') = (${table.unverifiedReason} is null)`,
    ),
    check(
      'attendance_event_stand_in_reason_valid',
      inList(table.noStandInReason, NO_STAND_IN_REASONS),
    ),
    check(
      'attendance_event_stand_in_matches_actor',
      sql`(${table.actingOrgId} is null) = (${table.noStandInReason} is not null)`,
    ),
    check(
      'attendance_event_person_together',
      sql`num_nulls(${table.workerId}, ${table.holderOrgId}, ${table.employerOrgId}) in (0, 3)`,
    ),
    check(
      'attendance_event_id_is_device_time',
      sql`substring(uuid_send(${table.id}) from 1 for 6) = substring(int8send(floor(extract(epoch from ${table.deviceTime}) * 1000)::bigint) from 3)`,
    ),
    ...grtPolicies(table, 'attendance_event'),
    pgPolicy('attendance_definer_insert', {
      for: 'insert',
      to: pmGrantDefiner,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
