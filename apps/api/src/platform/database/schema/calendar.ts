/**
 * The business calendars of spec 01 §6.6. Other areas hold a `calendar_ref` and keep no calendar
 * table of their own. Built so far: project calendars, of which the programme writes the kind
 * `schedule`.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { scheduleCalendarPolicies } from './programme-company.js';
import { projectScopePolicy } from './progress-scope.js';
import { projects } from './projects.js';

export const calendar = pgTable(
  'calendar',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    id: uuid('id').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    weekdaysOff: smallint('weekdays_off').array().notNull(),
    holidays: date('holidays').array().notNull(),
    extraWorkingDays: date('extra_working_days').array().notNull(),
    hoursPerDay: numeric('hours_per_day', { precision: 4, scale: 2, mode: 'number' }).notNull(),
  },
  (table) => [
    // The id comes from the client: unique within the project only, so it tells nothing of others.
    primaryKey({ name: 'calendar_pk', columns: [table.tenantId, table.projectId, table.id] }),
    foreignKey({
      name: 'calendar_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check('calendar_kind', sql`${table.kind} in ('project', 'schedule', 'banking', 'booking')`),
    check(
      'calendar_week',
      sql`${table.weekdaysOff} <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality(${table.weekdaysOff}) <= 6`,
    ),
    check('calendar_hours', sql`${table.hoursPerDay} > 0 and ${table.hoursPerDay} <= 24`),
    projectScopePolicy(table),
    ...scheduleCalendarPolicies(table.kind),
  ],
).enableRLS();
