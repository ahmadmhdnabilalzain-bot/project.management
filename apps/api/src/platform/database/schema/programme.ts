/** The programme written in the app (docs/design/programme.md §4). All tables are class WSH. */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { projectScopePolicy } from './progress-scope.js';
import { wbsNodes } from './project-structure.js';
import { projects } from './projects.js';
import { users } from './users.js';

const scope = {
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
};

/** One per project: its settings, and the version every change is checked against. */
export const programme = pgTable(
  'programme',
  {
    ...scope,
    projectStart: date('project_start').notNull(),
    dataDate: date('data_date'),
    mustFinishBy: date('must_finish_by'),
    lagCalendar: text('lag_calendar').notNull().default('predecessor'),
    projectFinish: date('project_finish'),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'programme_pk', columns: [table.tenantId, table.projectId] }),
    foreignKey({
      name: 'programme_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_author_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('programme_lag_calendar', sql`${table.lagCalendar} in ('predecessor', 'successor')`),
    projectScopePolicy(table),
  ],
).enableRLS();

const ofProgramme = (name: string, table: { tenantId: AnyPgColumn; projectId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [programme.tenantId, programme.projectId],
  }).onDelete('restrict');

export const programmeCalendar = pgTable(
  'programme_calendar',
  {
    ...scope,
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    weekdaysOff: smallint('weekdays_off').array().notNull(),
    holidays: date('holidays').array().notNull(),
    extraWorkingDays: date('extra_working_days').array().notNull(),
  },
  (table) => [
    // The id comes from the client: unique within the project only, so it tells nothing of others.
    primaryKey({
      name: 'programme_calendar_pk',
      columns: [table.tenantId, table.projectId, table.id],
    }),
    ofProgramme('programme_calendar_programme_fk', table),
    check(
      'programme_calendar_week',
      sql`${table.weekdaysOff} <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality(${table.weekdaysOff}) <= 6`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

export const programmeActivity = pgTable(
  'programme_activity',
  {
    ...scope,
    id: uuid('id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar'),
    kind: text('kind').notNull(),
    durationDays: integer('duration_days').notNull(),
    calendarId: uuid('calendar_id').notNull(),
    startNoEarlierThan: date('start_no_earlier_than'),
    startNoLaterThan: date('start_no_later_than'),
    finishNoEarlierThan: date('finish_no_earlier_than'),
    finishNoLaterThan: date('finish_no_later_than'),
    actualStart: date('actual_start'),
    actualFinish: date('actual_finish'),
    remainingDays: integer('remaining_days'),
    responsibleOrgId: uuid('responsible_org_id'),
    status: text('status').notNull(),
    earlyStart: date('early_start').notNull(),
    earlyFinish: date('early_finish').notNull(),
    lateStart: date('late_start'),
    lateFinish: date('late_finish'),
    totalFloatDays: integer('total_float_days'),
    freeFloatDays: integer('free_float_days'),
    critical: boolean('critical').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'programme_activity_pk',
      columns: [table.tenantId, table.projectId, table.id],
    }),
    // Deferred in the migration: one change may swap two codes.
    unique('programme_activity_code_uq').on(table.tenantId, table.projectId, table.code),
    ofProgramme('programme_activity_programme_fk', table),
    foreignKey({
      name: 'programme_activity_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_activity_calendar_fk',
      columns: [table.tenantId, table.projectId, table.calendarId],
      foreignColumns: [
        programmeCalendar.tenantId,
        programmeCalendar.projectId,
        programmeCalendar.id,
      ],
    }).onDelete('restrict'),
    index('programme_activity_node_idx').on(table.tenantId, table.projectId, table.wbsNodeId),
    check(
      'programme_activity_kind',
      sql`${table.kind} in ('task', 'start_milestone', 'finish_milestone')`,
    ),
    check(
      'programme_activity_duration',
      sql`case when ${table.kind} = 'task' then ${table.durationDays} between 1 and 20000 else ${table.durationDays} = 0 end`,
    ),
    check('programme_activity_status', sql`${table.status} in ('planned', 'started', 'done')`),
    projectScopePolicy(table),
  ],
).enableRLS();

const linkEnd = (
  name: string,
  table: { tenantId: AnyPgColumn; projectId: AnyPgColumn },
  end: AnyPgColumn,
) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId, end],
    foreignColumns: [programmeActivity.tenantId, programmeActivity.projectId, programmeActivity.id],
  }).onDelete('cascade');

export const programmeLink = pgTable(
  'programme_link',
  {
    ...scope,
    predecessorId: uuid('predecessor_id').notNull(),
    successorId: uuid('successor_id').notNull(),
    type: text('type').notNull(),
    lagDays: integer('lag_days').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'programme_link_pk',
      columns: [
        table.tenantId,
        table.projectId,
        table.predecessorId,
        table.successorId,
        table.type,
      ],
    }),
    linkEnd('programme_link_predecessor_fk', table, table.predecessorId),
    linkEnd('programme_link_successor_fk', table, table.successorId),
    index('programme_link_successor_idx').on(table.tenantId, table.projectId, table.successorId),
    check('programme_link_type', sql`${table.type} in ('FS', 'SS', 'FF', 'SF')`),
    check('programme_link_ends', sql`${table.predecessorId} <> ${table.successorId}`),
    projectScopePolicy(table),
  ],
).enableRLS();
