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
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { calendar } from './calendar.js';
import { companyReadPolicy, ownerWritesPolicies, ownStartPolicy } from './programme-company.js';
import { organisations } from './organisations.js';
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
    /** The main contractor that started it; only this company writes it. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    projectStart: date('project_start').notNull(),
    dataDate: date('data_date'),
    mustFinishBy: date('must_finish_by'),
    lagCalendar: text('lag_calendar').notNull().default('predecessor'),
    projectFinish: date('project_finish'),
    rowVersion: integer('row_version').notNull().default(1),
    /** The import that last replaced the content. */
    appliedImportId: uuid('applied_import_id'),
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
      name: 'programme_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_author_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('programme_lag_calendar', sql`${table.lagCalendar} in ('predecessor', 'successor')`),
    projectScopePolicy(table),
    ownStartPolicy(table.ownerOrgId),
  ],
).enableRLS();

const ofProgramme = (name: string, table: { tenantId: AnyPgColumn; projectId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [programme.tenantId, programme.projectId],
  }).onDelete('restrict');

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
    calendarRef: uuid('calendar_ref').notNull(),
    constraintType: text('constraint_type'),
    constraintDate: date('constraint_date'),
    constraint2Type: text('constraint2_type'),
    constraint2Date: date('constraint2_date'),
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
    /** Work of another company still holds this one: all a limited reader is told of it. */
    heldByOthers: boolean('held_by_others').notNull().default(false),
  },
  (table) => [
    primaryKey({
      name: 'programme_activity_pk',
      columns: [table.tenantId, table.projectId, table.id],
    }),
    // Deferred in the migration: one change may swap two codes.
    // The project comes last: the foreign key checks know only (tenant_id, project_id), and would
    // scan these indexes for every link of a large import instead of the primary key.
    unique('programme_activity_code_uq').on(table.tenantId, table.code, table.projectId),
    ofProgramme('programme_activity_programme_fk', table),
    foreignKey({
      name: 'programme_activity_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_activity_calendar_fk',
      columns: [table.tenantId, table.projectId, table.calendarRef],
      foreignColumns: [calendar.tenantId, calendar.projectId, calendar.id],
    }).onDelete('restrict'),
    index('programme_activity_node_idx').on(table.tenantId, table.wbsNodeId, table.projectId),
    check(
      'programme_activity_kind',
      sql`${table.kind} in ('task', 'start_milestone', 'finish_milestone')`,
    ),
    check(
      'programme_activity_duration',
      sql`case when ${table.kind} = 'task' then ${table.durationDays} between 1 and 20000 else ${table.durationDays} = 0 end`,
    ),
    // Design §3.6: a type goes with its date; a secondary is one "no earlier" with one "no later".
    check(
      'programme_activity_constraint',
      sql`(${table.constraintType} is null) = (${table.constraintDate} is null) and (${table.constraintType} is null or ${table.constraintType} in ('startNoEarlierThan', 'startNoLaterThan', 'finishNoEarlierThan', 'finishNoLaterThan', 'startOn', 'finishOn'))`,
    ),
    check(
      'programme_activity_constraint2',
      sql`(${table.constraint2Type} is null and ${table.constraint2Date} is null) or (${table.constraint2Date} is not null and ((${table.constraintType} in ('startNoEarlierThan', 'finishNoEarlierThan') and ${table.constraint2Type} in ('startNoLaterThan', 'finishNoLaterThan')) or (${table.constraintType} in ('startNoLaterThan', 'finishNoLaterThan') and ${table.constraint2Type} in ('startNoEarlierThan', 'finishNoEarlierThan'))) is true)`,
    ),
    check('programme_activity_status', sql`${table.status} in ('planned', 'started', 'done')`),
    projectScopePolicy(table),
    companyReadPolicy(table.responsibleOrgId),
    ...ownerWritesPolicies(),
  ],
).enableRLS();

const end = (column: string) =>
  sql.raw(
    `exists (select 1 from programme_activity a where a.tenant_id = programme_link.tenant_id and a.project_id = programme_link.project_id and a.id = programme_link.${column})`,
  );
const endsSeen = sql`${end('predecessor_id')} and ${end('successor_id')}`;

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
    // A link is seen with both its ends; the ends are under the policy of the activities.
    ...ownerWritesPolicies(),
    pgPolicy('programme_link_ends_seen', {
      as: 'restrictive',
      for: 'all',
      to: ['pm_app'],
      using: endsSeen,
      withCheck: endsSeen,
    }),
  ],
).enableRLS();
