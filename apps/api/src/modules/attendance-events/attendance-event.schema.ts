import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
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
import { users } from '../../platform/database/schema/users.js';
import { grtChildPolicies, grtPolicies } from '../../platform/grants/grt-table.js';
import {
  ASSURANCE_LEVELS,
  DECISIONS,
  ENTRY_REASONS,
  NO_STAND_IN_REASONS,
  REJECTION_REASONS,
  UNVERIFIED_REASONS,
  VERIFICATION_STATES,
} from './vocabulary.js';

const pmGrantDefiner = pgRole('pm_grant_definer').existing();
/** Owns the presence counts, which add up events across holders and return numbers only. */
const pmRosterDefiner = pgRole('pm_roster_definer').existing();

/**
 * One arrival or departure. A device's is made from one inbox row by
 * `pm_grants.record_attendance_event` in the ingest transaction; one typed by hand (no device) by
 * `pm_grants.record_manual_attendance`, for the holder of the worker. Append-only: no running role
 * may insert, change or delete a row; only the approval of an imported file changes the
 * verification of its rows. It names no person: `worker_ref` is
 * what the device sent, or the worker's id, and only the holder of the worker can read the name
 * (`docs/design/named-people-privacy.md`).
 */
export const attendanceEvents = pgTable(
  'attendance_event',
  {
    /** Starts with the device time (UUIDv7 layout), so that ids sort as the events do. */
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** Null, with the sequence and the owner, for an entry typed by hand. */
    deviceId: uuid('device_id'),
    deviceSeq: bigint('device_seq', { mode: 'number' }),
    deviceOwnerOrgId: uuid('device_owner_org_id'),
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
    /** Set, with the user who typed it, for an entry typed by hand only. */
    entryReason: text('entry_reason'),
    enteredBy: uuid('entered_by'),
    /** The earlier event of the same worker this entry corrects; that row is never touched. */
    correctsEventId: uuid('corrects_event_id'),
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
      sql`case when ${table.deviceId} is null then num_nonnulls(${table.actingOrgId}, ${table.noStandInReason}) = 0 else (${table.actingOrgId} is null) = (${table.noStandInReason} is not null) end`,
    ),
    check(
      'attendance_event_device_together',
      sql`num_nulls(${table.deviceId}, ${table.deviceSeq}, ${table.deviceOwnerOrgId}) in (0, 3)`,
    ),
    check(
      'attendance_event_hand_entry',
      sql`case when ${table.deviceId} is null then num_nonnulls(${table.entryReason}, ${table.enteredBy}, ${table.holderOrgId}) = 3 and ${table.verificationMethod} = 'manual' and ${table.assurance} is null else num_nonnulls(${table.entryReason}, ${table.enteredBy}, ${table.correctsEventId}) = 0 end`,
    ),
    check('attendance_event_entry_reason_valid', inList(table.entryReason, ENTRY_REASONS)),
    check(
      'attendance_event_correction_named',
      sql`(${table.entryReason} is not distinct from 'WRONG_RECORD') = (${table.correctsEventId} is not null)`,
    ),
    // Lets a decision and a correction name an event of the same project.
    unique('attendance_event_project_id_unique').on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: 'attendance_event_corrects_fk',
      columns: [table.tenantId, table.projectId, table.correctsEventId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attendance_event_entered_by_fk',
      columns: [table.tenantId, table.enteredBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    index('attendance_event_corrects_idx')
      .on(table.tenantId, table.correctsEventId)
      .where(sql`${table.correctsEventId} is not null`),
    // A company's entries typed by hand, in the order the review queue shows them.
    index('attendance_event_hand_queue_idx')
      .on(table.tenantId, table.projectId, table.holderOrgId, table.receivedAt, table.id)
      .where(sql`${table.deviceId} is null`),
    // The muster: a worker's last swipe, and the last arrival that still waits for a decision.
    index('attendance_event_worker_idx').on(
      table.tenantId,
      table.projectId,
      table.workerId,
      table.id,
    ),
    index('attendance_event_waiting_idx')
      .on(table.tenantId, table.projectId, table.workerId, table.id)
      .where(sql`${table.verification} = 'unverified' and ${table.direction} = 'in'`),
    check(
      'attendance_event_person_together',
      sql`num_nulls(${table.workerId}, ${table.holderOrgId}, ${table.employerOrgId}) in (0, 3)`,
    ),
    check(
      'attendance_event_id_is_device_time',
      sql`substring(uuid_send(${table.id}) from 1 for 6) = substring(int8send(floor(extract(epoch from ${table.deviceTime}) * 1000)::bigint) from 3)`,
    ),
    ...grtPolicies(table, 'attendance_event'),
    // Only `decide_attendance_import` changes a row, and only its verification.
    pgPolicy('attendance_definer_decide', {
      for: 'update',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    pgPolicy('roster_definer_read', {
      for: 'select',
      to: pmRosterDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    pgPolicy('attendance_definer_insert', {
      for: 'insert',
      to: pmGrantDefiner,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

/**
 * The co-signing of an entry typed by hand: one per event, never changed. A part of the event, so
 * it is visible to whoever holds a grant on it. A trigger lets only a second person of the holder
 * write one.
 */
export const attendanceEventDecisions = pgTable(
  'attendance_event_decision',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    eventId: uuid('event_id').notNull(),
    decision: text('decision').notNull(),
    refusalReason: text('refusal_reason'),
    decidedBy: uuid('decided_by').notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('attendance_event_decision_once').on(table.tenantId, table.eventId),
    foreignKey({
      name: 'attendance_event_decision_event_fk',
      columns: [table.tenantId, table.projectId, table.eventId],
      foreignColumns: [attendanceEvents.tenantId, attendanceEvents.projectId, attendanceEvents.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attendance_event_decision_user_fk',
      columns: [table.tenantId, table.decidedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('attendance_event_decision_valid', inList(table.decision, DECISIONS)),
    check('attendance_event_decision_reason_valid', inList(table.refusalReason, REJECTION_REASONS)),
    check(
      'attendance_event_decision_reason_matches',
      sql`(${table.decision} = 'rejected') = (${table.refusalReason} is not null)`,
    ),
    ...grtChildPolicies({ ...table, parentId: table.eventId }, 'attendance_event'),
    pgPolicy('roster_definer_read', {
      for: 'select',
      to: pmRosterDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    pgPolicy('attendance_definer_read', {
      for: 'select',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
