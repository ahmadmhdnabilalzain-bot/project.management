import { sql } from 'drizzle-orm';
import {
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
} from '@pm/contracts';
import { grtPolicies, grtWritePolicies } from '../../grants/grt-table.js';
import { inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { chairWrites, meetings, satellitePolicies } from './site-meetings.js';

const textLimit = sql.raw(String(MAX_MEETING_TEXT_LENGTH));

const keys = () => ({
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

/** The minutes being written: the issuing company's alone, until they are issued. */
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
    const own = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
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
    unique('meeting_minutes_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    check('meeting_minutes_status_valid', inList(table.status, MINUTES_STATUSES)),
    ...grtPolicies(table, 'meeting_minutes'),
    ...chairWrites('meeting_minutes', table.ownerOrgId),
  ],
).enableRLS();

/** Who was invited and whether they came, as printed on the issued version. */
export const meetingMinuteAttendees = pgTable(
  'meeting_minute_attendees',
  {
    ...keys(),
    recordType: text('record_type').notNull().default('meeting_minutes'),
    recordId: uuid('record_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    personName: text('person_name'),
    attendance: text('attendance').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'meeting_minute_attendees_minutes_fk',
      columns: [table.tenantId, table.projectId, table.recordId, table.ownerOrgId],
      foreignColumns: [
        meetingMinutes.tenantId,
        meetingMinutes.projectId,
        meetingMinutes.id,
        meetingMinutes.ownerOrgId,
      ],
    }).onDelete('restrict'),
    check('meeting_minute_attendees_record_type', sql`${table.recordType} = 'meeting_minutes'`),
    check('meeting_minute_attendees_attendance', inList(table.attendance, ATTENDANCE_VALUES)),
    ...satellitePolicies(table, 'meeting_minute_attendees'),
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
    ...chairWrites('meeting_minute_items', table.ownerOrgId),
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
    // The raiser, the company that acts and the company that checks; a reader changes nothing.
    pgPolicy('meeting_actions_party_updater', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${currentPartyOrgId} in (${table.ownerOrgId}, ${table.assigneeOrgId}, ${table.checkOrgId})`,
    }),
  ],
).enableRLS();

/** What happened to an action, in order: added to and never changed. */
export const meetingActionEvents = pgTable(
  'meeting_action_events',
  {
    ...keys(),
    recordType: text('record_type').notNull().default('meeting_action'),
    recordId: uuid('record_id').notNull(),
    kind: text('kind').notNull(),
    note: text('note'),
    byOrgId: uuid('by_org_id').notNull(),
    byUserId: uuid('by_user_id').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    const granted = sql`exists (select 1 from record_party_grant g where g.tenant_id = ${table.tenantId} and g.record_type = ${table.recordType} and g.record_id = ${table.recordId} and g.org_id = ${currentPartyOrgId})`;
    return [
      foreignKey({
        name: 'meeting_action_events_action_fk',
        columns: [table.tenantId, table.projectId, table.recordId, table.ownerOrgId],
        foreignColumns: [
          meetingActions.tenantId,
          meetingActions.projectId,
          meetingActions.id,
          meetingActions.ownerOrgId,
        ],
      }).onDelete('restrict'),
      check('meeting_action_events_record_type', sql`${table.recordType} = 'meeting_action'`),
      check('meeting_action_events_kind_valid', inList(table.kind, MEETING_ACTION_EVENT_KINDS)),
      check('meeting_action_events_note_length', sql`length(${table.note}) <= ${textLimit}`),
      index('meeting_action_events_record_idx').on(table.tenantId, table.recordId, table.at),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      pgPolicy('grt_record_grant', {
        as: 'restrictive',
        for: 'all',
        to: 'pm_app',
        using: granted,
        withCheck: granted,
      }),
      // Written in the name of the caller's own company, by one of the three parties.
      pgPolicy('meeting_action_events_party_inserter', {
        as: 'restrictive',
        for: 'insert',
        to: 'pm_app',
        withCheck: sql`${table.byOrgId} = ${currentPartyOrgId} and exists (select 1 from meeting_actions a where a.tenant_id = ${table.tenantId} and a.id = ${table.recordId} and ${currentPartyOrgId} in (a.owner_org_id, a.assignee_org_id, a.check_org_id))`,
      }),
      ...grtWritePolicies(),
    ];
  },
).enableRLS();
