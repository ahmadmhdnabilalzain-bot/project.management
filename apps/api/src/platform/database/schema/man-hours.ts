/**
 * The hours each company worked on the project, month by month (design `04-hse-incidents.md`
 * §3.10). Class WSH: which company reads which row is the service's rule (§6.2).
 */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn } from './common.js';
import { organisations } from './organisations.js';
import { tenantProjectScope } from './permits.js';
import { projects } from './projects.js';
import { users } from './users.js';

const instant = (name: string) => timestamp(name, { withTimezone: true });
const tenths = (name: string) => numeric(name, { precision: 12, scale: 1, mode: 'number' });

export const manHours = pgTable(
  'man_hours',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    periodStart: date('period_start').notNull(),
    hoursWorked: tenths('hours_worked').notNull(),
    headcountAverage: tenths('headcount_avg'),
    source: text('source').notNull().default('manual'),
    sourceNote: text('source_note').notNull(),
    status: text('status').notNull().default('provisional'),
    enteredBy: uuid('entered_by').notNull(),
    enteredAt: instant('entered_at').notNull(),
    confirmedBy: uuid('confirmed_by'),
    confirmedAt: instant('confirmed_at'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('man_hours_month_uq').on(
      table.tenantId,
      table.projectId,
      table.organisationId,
      table.periodStart,
    ),
    foreignKey({
      name: 'man_hours_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'man_hours_organisation_fk',
      columns: [table.tenantId, table.organisationId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'man_hours_entered_by_fk',
      columns: [table.tenantId, table.enteredBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('man_hours_month_start', sql`extract(day from ${table.periodStart}) = 1`),
    check('man_hours_hours_valid', sql`${table.hoursWorked} >= 0`),
    check('man_hours_headcount_valid', sql`${table.headcountAverage} >= 0`),
    check('man_hours_source_valid', sql`${table.source} in ('manual', 'timekeeping')`),
    check('man_hours_status_valid', sql`${table.status} in ('provisional', 'confirmed')`),
    check(
      'man_hours_confirmation_valid',
      sql`(${table.status} = 'confirmed') = (${table.confirmedBy} is not null and ${table.confirmedAt} is not null)`,
    ),
    check('man_hours_second_person', sql`${table.confirmedBy} <> ${table.enteredBy}`),
    tenantProjectScope(table),
  ],
);
