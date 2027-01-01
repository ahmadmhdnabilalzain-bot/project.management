import { type SQL, sql } from 'drizzle-orm';
import {
  index,
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ATTENDANCE_VALUES,
  MAX_MEETING_TEXT_LENGTH,
  MAX_MEETING_TITLE_LENGTH,
  MEETING_SERIES_STATUSES,
  MEETING_SERIES_TYPES,
  MEETING_STATUSES,
  SERIES_CODE_PATTERN,
} from '@pm/contracts';
import { grtPolicies, grtWritePolicies } from '../../grants/grt-table.js';
import { inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { projects } from './projects.js';
import { users } from './users.js';

const textLimit = sql.raw(String(MAX_MEETING_TEXT_LENGTH));
const titleLimit = sql.raw(String(MAX_MEETING_TITLE_LENGTH));

/**
 * Whether the acting company runs the record: it holds the originator grant on it. That is the
 * chair, and after a hand-over the company the records were given to (RULINGS section 21).
 * `owner_org_id` stays the company that made the series, and keeps its numbers.
 */
export const runs = (tenantId: AnyPgColumn, recordType: SQL | AnyPgColumn, recordId: AnyPgColumn) =>
  sql`exists (select 1 from record_party_grant g where g.tenant_id = ${tenantId} and g.record_type = ${recordType} and g.record_id = ${recordId} and g.org_id = ${currentPartyOrgId} and g.grant_role = 'originator')`;

/** Who writes a meeting record; the grant alone lets others read it. */
export const chairWrites = (table: string, inserts: SQL, updates: SQL) => [
  pgPolicy(`${table}_chair_inserter`, {
    as: 'restrictive',
    for: 'insert',
    to: 'pm_app',
    withCheck: inserts,
  }),
  pgPolicy(`${table}_chair_updater`, {
    as: 'restrictive',
    for: 'update',
    to: 'pm_app',
    using: updates,
  }),
];

const envelope = () => ({
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  rowVersion: integer('row_version').notNull().default(1),
});

export const meetingSeries = pgTable(
  'meeting_series',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    code: text('code').notNull(),
    /** The series' own counter in the numbering service, so no two series share one. */
    numberingPrefix: text('numbering_prefix').notNull(),
    type: text('type').notNull(),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    recurrenceRrule: text('recurrence_rrule'),
    firstDate: date('first_date').notNull(),
    defaultTime: time('default_time').notNull(),
    durationMin: smallint('duration_min').notNull(),
    venueText: text('venue_text'),
    onlineLink: text('online_link'),
    status: text('status').notNull().default('active'),
    endReason: text('end_reason'),
    ...envelope(),
  },
  (table) => [
    foreignKey({
      name: 'meeting_series_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_series_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_series_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    // Per chair, never per project: a taken code must not reveal another company's series.
    unique('meeting_series_code_uq').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.code,
    ),
    unique('meeting_series_prefix_uq').on(table.tenantId, table.projectId, table.numberingPrefix),
    // The target of the foreign keys that keep a series' rows in its chair's ownership.
    unique('meeting_series_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    check('meeting_series_code_valid', sql`${table.code} ~ ${sql.raw(`'${SERIES_CODE_PATTERN}'`)}`),
    check('meeting_series_type_valid', inList(table.type, MEETING_SERIES_TYPES)),
    check('meeting_series_status_valid', inList(table.status, MEETING_SERIES_STATUSES)),
    check(
      'meeting_series_end_has_reason',
      sql`(${table.status} = 'ended') = (${table.endReason} is not null)`,
    ),
    check('meeting_series_end_reason_length', sql`length(${table.endReason}) <= ${textLimit}`),
    check('meeting_series_has_title', sql`num_nonnulls(${table.titleEn}, ${table.titleAr}) > 0`),
    check(
      'meeting_series_text_length',
      sql`length(${table.titleEn}) <= ${titleLimit} and length(${table.titleAr}) <= ${titleLimit} and length(${table.venueText}) <= ${textLimit} and length(${table.onlineLink}) <= ${textLimit} and length(${table.recurrenceRrule}) <= 40`,
    ),
    check('meeting_series_duration_valid', sql`${table.durationMin} between 5 and 720`),
    ...grtPolicies(table, 'meeting_series'),
    // A new series is its maker's; the originator grant is given right after it.
    ...chairWrites(
      'meeting_series',
      sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      runs(table.tenantId, sql`'meeting_series'`, table.id),
    ),
  ],
).enableRLS();

export const meetings = pgTable(
  'meetings',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    seriesId: uuid('series_id').notNull(),
    sequenceNo: integer('sequence_no').notNull(),
    ref: text('ref').notNull(),
    occurrenceDate: date('occurrence_date').notNull(),
    /** The date of the rule this meeting was generated for. A reschedule never moves it. */
    slotDate: date('slot_date').notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('scheduled'),
    cancelReason: text('cancel_reason'),
    needsMove: boolean('needs_move').notNull().default(false),
    venueText: text('venue_text'),
    onlineLink: text('online_link'),
    heldAt: timestamp('held_at', { withTimezone: true }),
    ...envelope(),
  },
  (table) => [
    foreignKey({
      name: 'meetings_series_fk',
      columns: [table.tenantId, table.projectId, table.seriesId, table.ownerOrgId],
      foreignColumns: [
        meetingSeries.tenantId,
        meetingSeries.projectId,
        meetingSeries.id,
        meetingSeries.ownerOrgId,
      ],
    }).onDelete('restrict'),
    unique('meetings_sequence_uq').on(table.tenantId, table.seriesId, table.sequenceNo),
    unique('meetings_project_uq').on(table.tenantId, table.projectId, table.id),
    unique('meetings_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('meetings_list_idx').on(table.tenantId, table.projectId, table.scheduledAt, table.id),
    unique('meetings_owner_uq').on(table.tenantId, table.projectId, table.id, table.ownerOrgId),
    // Makes the generator safe to repeat.
    uniqueIndex('meetings_occurrence_uq')
      .on(table.tenantId, table.seriesId, table.occurrenceDate)
      .where(sql`${table.status} <> 'cancelled'`),
    check('meetings_status_valid', inList(table.status, MEETING_STATUSES)),
    check(
      'meetings_cancel_has_reason',
      sql`(${table.status} = 'cancelled') = (${table.cancelReason} is not null)`,
    ),
    check(
      'meetings_held_has_time',
      sql`(${table.status} = 'held') = (${table.heldAt} is not null)`,
    ),
    check(
      'meetings_text_length',
      sql`length(${table.cancelReason}) <= ${textLimit} and length(${table.venueText}) <= ${textLimit} and length(${table.onlineLink}) <= ${textLimit}`,
    ),
    ...grtPolicies(table, 'meeting'),
    ...chairWrites(
      'meetings',
      runs(table.tenantId, sql`'meeting_series'`, table.seriesId),
      runs(table.tenantId, sql`'meeting'`, table.id),
    ),
  ],
).enableRLS();

/**
 * GRT satellite rows (agenda items, invitees, attendees): not records of their own, readable by whoever holds
 * a grant on the record they name, written by whoever runs that record.
 */
const satellitePolicies = (
  table: {
    readonly tenantId: AnyPgColumn;
    readonly projectId: AnyPgColumn;
    readonly ownerOrgId: AnyPgColumn;
    readonly recordType: AnyPgColumn;
    readonly recordId: AnyPgColumn;
  },
  name: string,
) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const granted = sql`exists (select 1 from record_party_grant g where g.tenant_id = ${table.tenantId} and g.record_type = ${table.recordType} and g.record_id = ${table.recordId} and g.org_id = ${currentPartyOrgId})`;
  const writes = runs(table.tenantId, table.recordType, table.recordId);
  return [
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    pgPolicy('grt_record_grant', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: granted,
      withCheck: granted,
    }),
    ...chairWrites(name, writes, writes),
    ...grtWritePolicies(),
    pgPolicy(`${name}_chair_remover`, {
      as: 'restrictive',
      for: 'delete',
      to: 'pm_app',
      using: writes,
    }),
  ];
};

const agendaColumns = () => ({
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
  seq: smallint('seq').notNull(),
  titleEn: text('title_en'),
  titleAr: text('title_ar'),
  timeMin: smallint('time_min'),
  source: text('source').notNull().default('manual'),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

const agendaChecks = (
  name: string,
  table: Record<'source' | 'titleEn' | 'titleAr', AnyPgColumn>,
) => [
  check(`${name}_source_valid`, inList(table.source, ['auto', 'manual', 'carried_forward'])),
  check(`${name}_has_title`, sql`num_nonnulls(${table.titleEn}, ${table.titleAr}) > 0`),
  check(
    `${name}_text_length`,
    sql`length(${table.titleEn}) <= ${titleLimit} and length(${table.titleAr}) <= ${titleLimit}`,
  ),
];

/** The agenda being written: for whoever runs the meeting alone, until it is issued. */
export const meetingAgendaDrafts = pgTable(
  'meeting_agenda_drafts',
  { ...agendaColumns(), meetingId: uuid('meeting_id').notNull() },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    // The unsent agenda goes with the meeting when its records are handed over.
    const own = runs(table.tenantId, sql`'meeting'`, table.meetingId);
    return [
      foreignKey({
        name: 'meeting_agenda_drafts_meeting_fk',
        columns: [table.tenantId, table.projectId, table.meetingId, table.ownerOrgId],
        foreignColumns: [meetings.tenantId, meetings.projectId, meetings.id, meetings.ownerOrgId],
      }).onDelete('restrict'),
      unique('meeting_agenda_drafts_seq_uq').on(table.tenantId, table.meetingId, table.seq),
      ...agendaChecks('meeting_agenda_drafts', table),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      pgPolicy('prv_owner_org', {
        as: 'restrictive',
        for: 'all',
        to: 'pm_app',
        using: own,
        withCheck: own,
      }),
    ];
  },
).enableRLS();

/** The issued agenda: whoever holds the meeting reads it, a company suspended since included. */
export const agendaItems = pgTable(
  'agenda_items',
  {
    ...agendaColumns(),
    recordType: text('record_type').notNull().default('meeting'),
    recordId: uuid('record_id').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'agenda_items_meeting_fk',
      columns: [table.tenantId, table.projectId, table.recordId, table.ownerOrgId],
      foreignColumns: [meetings.tenantId, meetings.projectId, meetings.id, meetings.ownerOrgId],
    }).onDelete('restrict'),
    unique('agenda_items_seq_uq').on(table.tenantId, table.recordId, table.seq),
    check('agenda_items_record_type', sql`${table.recordType} = 'meeting'`),
    ...agendaChecks('agenda_items', table),
    ...satellitePolicies(table, 'agenda_items'),
  ],
).enableRLS();

/** A participant of the series, and optionally one of its people. */
export const meetingSeriesInvitees = pgTable(
  'meeting_series_invitees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    recordType: text('record_type').notNull().default('meeting_series'),
    recordId: uuid('record_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    userId: uuid('user_id'),
    roleLabel: text('role_label'),
  },
  (table) => [
    foreignKey({
      name: 'meeting_series_invitees_series_fk',
      columns: [table.tenantId, table.projectId, table.recordId, table.ownerOrgId],
      foreignColumns: [
        meetingSeries.tenantId,
        meetingSeries.projectId,
        meetingSeries.id,
        meetingSeries.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_series_invitees_org_fk',
      columns: [table.tenantId, table.organisationId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_series_invitees_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('meeting_series_invitees_uq')
      .on(table.tenantId, table.recordId, table.organisationId, table.userId)
      .nullsNotDistinct(),
    check('meeting_series_invitees_record_type', sql`${table.recordType} = 'meeting_series'`),
    check('meeting_series_invitees_role_length', sql`length(${table.roleLabel}) <= 100`),
    ...satellitePolicies(table, 'meeting_series_invitees'),
  ],
).enableRLS();

/** Who was invited to one meeting, and whether they came. A company without a login counts too. */
export const meetingAttendees = pgTable(
  'meeting_attendees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    recordType: text('record_type').notNull().default('meeting'),
    recordId: uuid('record_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    userId: uuid('user_id'),
    roleLabel: text('role_label'),
    attendance: text('attendance'),
    recordedBy: uuid('recorded_by'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }),
  },
  (table) => [
    index('meeting_attendees_person_idx').on(
      table.tenantId,
      table.projectId,
      table.organisationId,
      table.userId,
    ),
    foreignKey({
      name: 'meeting_attendees_meeting_fk',
      columns: [table.tenantId, table.projectId, table.recordId, table.ownerOrgId],
      foreignColumns: [meetings.tenantId, meetings.projectId, meetings.id, meetings.ownerOrgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_attendees_org_fk',
      columns: [table.tenantId, table.organisationId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_attendees_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('meeting_attendees_uq')
      .on(table.tenantId, table.recordId, table.organisationId, table.userId)
      .nullsNotDistinct(),
    check('meeting_attendees_record_type', sql`${table.recordType} = 'meeting'`),
    check('meeting_attendees_attendance_valid', inList(table.attendance, ATTENDANCE_VALUES)),
    check('meeting_attendees_role_length', sql`length(${table.roleLabel}) <= 100`),
    ...satellitePolicies(table, 'meeting_attendees'),
  ],
).enableRLS();
