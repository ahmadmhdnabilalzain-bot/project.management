import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ATTENDANCE_VALUES,
  DECIDING_PARTY_CLASSES,
  MAX_MEETING_TEXT_LENGTH,
  MEETING_ACTION_EVENT_KINDS,
  MEETING_ACTION_STATUSES,
  MINUTE_ITEM_KINDS,
  MINUTE_VISIBILITIES,
  MINUTES_STATUSES,
  NO_COPY_REASONS,
} from '@pm/contracts';
import { grtChildPolicies, grtPolicies } from '../../grants/grt-table.js';
import { inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { chairWrites, meetings, runs } from './site-meetings.js';

const textLimit = sql.raw(String(MAX_MEETING_TEXT_LENGTH));

const keys = () => ({
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

/** A new row is the acting company's own; a changed one is of a record that company runs. */
const chairsMinutes = (
  table: { tenantId: AnyPgColumn; ownerOrgId: AnyPgColumn },
  name: string,
  recordType: 'meeting_minutes' | 'minutes_item',
  recordId: AnyPgColumn,
) =>
  chairWrites(
    name,
    sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    runs(table.tenantId, sql.raw(`'${recordType}'`), recordId),
  );

/** The companies that run an action: they hold the originator grant on it. */
const runnersOfAction = (tenantId: AnyPgColumn, actionId: AnyPgColumn) =>
  sql`array(select g.org_id from record_party_grant g where g.tenant_id = ${tenantId} and g.record_type = 'meeting_action' and g.record_id = ${actionId} and g.grant_role = 'originator')`;

/** The minutes being written: whoever runs the meeting has them alone, until they are issued. */
export const meetingMinuteDrafts = pgTable(
  'meeting_minute_drafts',
  {
    ...keys(),
    meetingId: uuid('meeting_id').notNull(),
    items: jsonb('items').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    const own = runs(table.tenantId, sql`'meeting'`, table.meetingId);
    return [
      foreignKey({
        name: 'meeting_minute_drafts_meeting_fk',
        columns: [table.tenantId, table.projectId, table.meetingId],
        foreignColumns: [meetings.tenantId, meetings.projectId, meetings.id],
      }).onDelete('restrict'),
      unique('meeting_minute_drafts_meeting_uq').on(table.tenantId, table.meetingId),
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

/** One issued version of the minutes of a meeting. Never changed in place. */
export const meetingMinutes = pgTable(
  'meeting_minutes',
  {
    ...keys(),
    meetingId: uuid('meeting_id').notNull(),
    versionNo: smallint('version_no').notNull(),
    status: text('status').notNull().default('issued_for_comment'),
    meetingRef: text('meeting_ref').notNull(),
    heldOn: date('held_on').notNull(),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    issuedBy: uuid('issued_by').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'meeting_minutes_meeting_fk',
      columns: [table.tenantId, table.projectId, table.meetingId],
      foreignColumns: [meetings.tenantId, meetings.projectId, meetings.id],
    }).onDelete('restrict'),
    unique('meeting_minutes_version_uq').on(table.tenantId, table.meetingId, table.versionNo),
    unique('meeting_minutes_project_uq').on(table.tenantId, table.projectId, table.id),
    unique('meeting_minutes_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    check('meeting_minutes_status_valid', inList(table.status, MINUTES_STATUSES)),
    ...grtPolicies(table, 'meeting_minutes'),
    ...chairsMinutes(table, 'meeting_minutes', 'meeting_minutes', table.id),
  ],
).enableRLS();

/** Who was invited and whether they came, as printed on the issued version. */
export const meetingMinuteAttendees = pgTable(
  'meeting_minute_attendees',
  {
    ...keys(),
    minutesId: uuid('minutes_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    personName: text('person_name'),
    attendance: text('attendance').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'meeting_minute_attendees_minutes_fk',
      columns: [table.tenantId, table.projectId, table.minutesId, table.ownerOrgId],
      foreignColumns: [
        meetingMinutes.tenantId,
        meetingMinutes.projectId,
        meetingMinutes.id,
        meetingMinutes.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_minute_attendees_parent_fk',
      columns: [table.tenantId, table.projectId, table.minutesId],
      foreignColumns: [meetingMinutes.tenantId, meetingMinutes.projectId, meetingMinutes.id],
    }).onDelete('restrict'),
    check('meeting_minute_attendees_attendance', inList(table.attendance, ATTENDANCE_VALUES)),
    ...grtChildPolicies({ ...table, parentId: table.minutesId }, 'meeting_minutes'),
    ...chairsMinutes(table, 'meeting_minute_attendees', 'meeting_minutes', table.minutesId),
  ],
).enableRLS();

/** A company that was to have a copy and could not be given one when the minutes were issued. */
export const meetingMinuteNoCopies = pgTable(
  'meeting_minute_no_copies',
  {
    ...keys(),
    minutesId: uuid('minutes_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    reason: text('reason').notNull(),
    givenAt: timestamp('given_at', { withTimezone: true }),
    givenBy: uuid('given_by'),
  },
  (table) => [
    foreignKey({
      name: 'meeting_minute_no_copies_minutes_fk',
      columns: [table.tenantId, table.projectId, table.minutesId, table.ownerOrgId],
      foreignColumns: [
        meetingMinutes.tenantId,
        meetingMinutes.projectId,
        meetingMinutes.id,
        meetingMinutes.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_minute_no_copies_parent_fk',
      columns: [table.tenantId, table.projectId, table.minutesId],
      foreignColumns: [meetingMinutes.tenantId, meetingMinutes.projectId, meetingMinutes.id],
    }).onDelete('restrict'),
    unique('meeting_minute_no_copies_uq').on(table.tenantId, table.minutesId, table.organisationId),
    check('meeting_minute_no_copies_reason', inList(table.reason, NO_COPY_REASONS)),
    ...grtChildPolicies({ ...table, parentId: table.minutesId }, 'meeting_minutes'),
    ...chairsMinutes(table, 'meeting_minute_no_copies', 'meeting_minutes', table.minutesId),
    // A grant on the minutes is not enough: how another company stands is the chair's alone.
    pgPolicy('meeting_minute_no_copies_chair_reader', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: runs(table.tenantId, sql`'meeting_minutes'`, table.minutesId),
    }),
  ],
).enableRLS();

/** One issued item. Each has its own grants, so a restricted item is absent for the others. */
export const meetingMinuteItems = pgTable(
  'meeting_minute_items',
  {
    ...keys(),
    minutesId: uuid('minutes_id').notNull(),
    itemKey: uuid('item_key').notNull(),
    seq: smallint('seq').notNull(),
    kind: text('kind').notNull(),
    textEn: text('text_en'),
    textAr: text('text_ar'),
    decidedByPartyClass: text('decided_by_party_class'),
    contractualFlag: boolean('contractual_flag').notNull(),
    visibility: text('visibility').notNull(),
    hasCost: boolean('has_cost').notNull(),
    /** Kept so that a copy given later follows the same rule as at issue. */
    taggedOrgIds: uuid('tagged_org_ids').array().notNull(),
    actionId: uuid('action_id'),
  },
  (table) => [
    foreignKey({
      name: 'meeting_minute_items_minutes_fk',
      columns: [table.tenantId, table.projectId, table.minutesId, table.ownerOrgId],
      foreignColumns: [
        meetingMinutes.tenantId,
        meetingMinutes.projectId,
        meetingMinutes.id,
        meetingMinutes.ownerOrgId,
      ],
    }).onDelete('restrict'),
    unique('meeting_minute_items_key_uq').on(table.tenantId, table.minutesId, table.itemKey),
    check('meeting_minute_items_kind_valid', inList(table.kind, MINUTE_ITEM_KINDS)),
    check('meeting_minute_items_visibility_valid', inList(table.visibility, MINUTE_VISIBILITIES)),
    check(
      'meeting_minute_items_decided_valid',
      inList(table.decidedByPartyClass, DECIDING_PARTY_CLASSES),
    ),
    check(
      'meeting_minute_items_decision_has_party',
      sql`${table.kind} <> 'decision' or ${table.decidedByPartyClass} is not null`,
    ),
    check('meeting_minute_items_has_text', sql`num_nonnulls(${table.textEn}, ${table.textAr}) > 0`),
    check(
      'meeting_minute_items_text_length',
      sql`length(${table.textEn}) <= ${textLimit} and length(${table.textAr}) <= ${textLimit}`,
    ),
    ...grtPolicies(table, 'minutes_item'),
    ...chairsMinutes(table, 'meeting_minute_items', 'minutes_item', table.id),
  ],
).enableRLS();

/** What a company was asked to do, with who checks it and when. */
export const meetingActions = pgTable(
  'meeting_actions',
  {
    ...keys(),
    ref: text('ref').notNull(),
    seriesId: uuid('series_id').notNull(),
    meetingId: uuid('meeting_id').notNull(),
    itemKey: uuid('item_key').notNull(),
    textEn: text('text_en'),
    textAr: text('text_ar'),
    assigneeOrgId: uuid('assignee_org_id').notNull(),
    /** The company without a login the assignee acts for (L-061). */
    forOrgId: uuid('for_org_id'),
    assigneeUserId: uuid('assignee_user_id'),
    assigneeName: text('assignee_name'),
    dueOn: date('due_on').notNull(),
    checkOrgId: uuid('check_org_id').notNull(),
    checkOn: date('check_on').notNull(),
    hasCost: boolean('has_cost').notNull(),
    status: text('status').notNull().default('open'),
    /** Set by the first flag of the checking company, so its notice leaves once. */
    flaggedAt: timestamp('flagged_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    foreignKey({
      name: 'meeting_actions_meeting_fk',
      columns: [table.tenantId, table.projectId, table.meetingId],
      foreignColumns: [meetings.tenantId, meetings.projectId, meetings.id],
    }).onDelete('restrict'),
    unique('meeting_actions_ref_uq').on(table.tenantId, table.projectId, table.ref),
    unique('meeting_actions_project_uq').on(table.tenantId, table.projectId, table.id),
    unique('meeting_actions_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    index('meeting_actions_series_idx').on(table.tenantId, table.projectId, table.seriesId),
    check('meeting_actions_status_valid', inList(table.status, MEETING_ACTION_STATUSES)),
    check('meeting_actions_check_day', sql`${table.checkOn} >= ${table.dueOn}`),
    check('meeting_actions_has_text', sql`num_nonnulls(${table.textEn}, ${table.textAr}) > 0`),
    check(
      'meeting_actions_text_length',
      sql`length(${table.textEn}) <= ${textLimit} and length(${table.textAr}) <= ${textLimit}`,
    ),
    ...grtPolicies(table, 'meeting_action'),
    pgPolicy('meeting_actions_raiser_inserter', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
    // Who runs the action, the company that acts and the company that checks; a reader changes
    // nothing.
    pgPolicy('meeting_actions_party_updater', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${currentPartyOrgId} = any(array[${table.assigneeOrgId}, ${table.checkOrgId}] || ${runnersOfAction(table.tenantId, table.id)})`,
    }),
  ],
).enableRLS();

/** What happened to an action, in order: added to and never changed. */
export const meetingActionEvents = pgTable(
  'meeting_action_events',
  {
    ...keys(),
    actionId: uuid('action_id').notNull(),
    kind: text('kind').notNull(),
    note: text('note'),
    byOrgId: uuid('by_org_id').notNull(),
    byUserId: uuid('by_user_id').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'meeting_action_events_action_fk',
      columns: [table.tenantId, table.projectId, table.actionId, table.ownerOrgId],
      foreignColumns: [
        meetingActions.tenantId,
        meetingActions.projectId,
        meetingActions.id,
        meetingActions.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_action_events_parent_fk',
      columns: [table.tenantId, table.projectId, table.actionId],
      foreignColumns: [meetingActions.tenantId, meetingActions.projectId, meetingActions.id],
    }).onDelete('restrict'),
    check('meeting_action_events_kind_valid', inList(table.kind, MEETING_ACTION_EVENT_KINDS)),
    check('meeting_action_events_note_length', sql`length(${table.note}) <= ${textLimit}`),
    index('meeting_action_events_record_idx').on(table.tenantId, table.actionId, table.at),
    ...grtChildPolicies({ ...table, parentId: table.actionId }, 'meeting_action'),
    // Written in the name of the caller's own company, by one of the three parties.
    pgPolicy('meeting_action_events_party_inserter', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.byOrgId} = ${currentPartyOrgId} and exists (select 1 from meeting_actions a where a.tenant_id = ${table.tenantId} and a.id = ${table.actionId} and ${currentPartyOrgId} = any(array[a.assignee_org_id, a.check_org_id] || ${runnersOfAction(table.tenantId, table.actionId)}))`,
    }),
  ],
).enableRLS();
