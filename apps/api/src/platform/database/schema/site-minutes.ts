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
  MINUTES_COMMENT_LANGUAGES,
  MINUTES_COMMENT_STATUSES,
  MINUTES_STATUSES,
  NO_COPY_REASONS,
} from '@pm/contracts';
import { grtChildPolicies, grtPolicies } from '../../grants/grt-table.js';
import { inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { chairWrites, meetings } from './site-meetings.js';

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
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by'),
    /** The name as printed: other companies may not read the chair company's users. */
    approvedByName: text('approved_by_name'),
    workflowInstanceId: uuid('workflow_instance_id'),
    /** Comments are taken until then; null for minutes issued before there were comments. */
    commentWindowClosesAt: timestamp('comment_window_closes_at', { withTimezone: true }),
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
    check(
      'meeting_minutes_approval_whole',
      sql`(${table.status} = 'approved') = (${table.approvedAt} is not null and ${table.approvedBy} is not null and ${table.approvedByName} is not null)`,
    ),
    ...grtPolicies(table, 'meeting_minutes'),
    ...chairWrites('meeting_minutes', table.ownerOrgId),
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
    ...chairWrites('meeting_minute_attendees', table.ownerOrgId),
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
    ...chairWrites('meeting_minute_no_copies', table.ownerOrgId),
    // A grant on the minutes is not enough: how another company stands is the chair's alone.
    pgPolicy('meeting_minute_no_copies_chair_reader', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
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
    // The raiser, the company that acts and the company that checks; a reader changes nothing.
    pgPolicy('meeting_actions_party_updater', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${currentPartyOrgId} = any(array[${table.ownerOrgId}, ${table.assigneeOrgId}, ${table.checkOrgId}])`,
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
    /** Accepted by a company of its own work, with nobody else of it to report or to accept. */
    selfChecked: boolean('self_checked').notNull().default(false),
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
    check(
      'meeting_action_events_self_checked_only_accepted',
      sql`not ${table.selfChecked} or ${table.kind} = 'accepted'`,
    ),
    check('meeting_action_events_note_length', sql`length(${table.note}) <= ${textLimit}`),
    index('meeting_action_events_record_idx').on(table.tenantId, table.actionId, table.at),
    ...grtChildPolicies({ ...table, parentId: table.actionId }, 'meeting_action'),
    // Written in the name of the caller's own company, by one of the three parties.
    pgPolicy('meeting_action_events_party_inserter', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.byOrgId} = ${currentPartyOrgId} and exists (select 1 from meeting_actions a where a.tenant_id = ${table.tenantId} and a.id = ${table.actionId} and ${currentPartyOrgId} = any(array[a.owner_org_id, a.assignee_org_id, a.check_org_id]))`,
    }),
  ],
).enableRLS();

/**
 * What a company said about issued minutes. Its own company and the chair company read it; the
 * chair company answers it.
 */
export const meetingMinuteComments = pgTable(
  'meeting_minute_comments',
  {
    ...keys(),
    minutesId: uuid('minutes_id').notNull(),
    /** The company that issued the minutes, which the foreign key holds to them. */
    chairOrgId: uuid('chair_org_id').notNull(),
    itemKey: uuid('item_key'),
    body: text('body').notNull(),
    lang: text('lang').notNull(),
    byUserId: uuid('by_user_id').notNull(),
    /** The name as printed: the chair company may not read another company's users. */
    byName: text('by_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    status: text('status').notNull().default('open'),
    resolutionNote: text('resolution_note'),
    resolvedBy: uuid('resolved_by'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'meeting_minute_comments_minutes_fk',
      columns: [table.tenantId, table.projectId, table.minutesId, table.chairOrgId],
      foreignColumns: [
        meetingMinutes.tenantId,
        meetingMinutes.projectId,
        meetingMinutes.id,
        meetingMinutes.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'meeting_minute_comments_item_fk',
      columns: [table.tenantId, table.minutesId, table.itemKey],
      foreignColumns: [
        meetingMinuteItems.tenantId,
        meetingMinuteItems.minutesId,
        meetingMinuteItems.itemKey,
      ],
    }).onDelete('restrict'),
    index('meeting_minute_comments_minutes_idx').on(table.tenantId, table.minutesId),
    check('meeting_minute_comments_lang_valid', inList(table.lang, MINUTES_COMMENT_LANGUAGES)),
    check('meeting_minute_comments_status_valid', inList(table.status, MINUTES_COMMENT_STATUSES)),
    check(
      'meeting_minute_comments_answer_whole',
      sql`(${table.status} = 'open') = (${table.resolvedAt} is null and ${table.resolvedBy} is null)`,
    ),
    check(
      'meeting_minute_comments_rejection_reason',
      sql`${table.status} <> 'rejected' or ${table.resolutionNote} is not null`,
    ),
    check(
      'meeting_minute_comments_text_length',
      sql`length(${table.body}) <= ${textLimit} and length(${table.resolutionNote}) <= ${textLimit}`,
    ),
    ...grtPolicies(table, 'minutes_comment'),
    // Written in the writer's own name, on minutes the writer's company reads.
    pgPolicy('meeting_minute_comments_writer_inserter', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and exists (select 1 from ${meetingMinutes} where ${meetingMinutes.id} = ${table.minutesId} and ${meetingMinutes.status} = 'issued_for_comment')`,
    }),
    pgPolicy('meeting_minute_comments_chair_updater', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${table.chairOrgId} = ${currentPartyOrgId}`,
    }),
  ],
).enableRLS();
