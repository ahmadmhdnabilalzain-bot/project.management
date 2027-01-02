/**
 * The weekly plan (design programme.md §4): what a company committed to do in a week and whether it
 * did. The activity is named as it was then, with no key to it: that one may be deleted later.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { organisations } from './organisations.js';
import { companyRowsPolicy, recorderPolicies } from './programme-company.js';
import { projectScopePolicy } from './progress-scope.js';
import { projects } from './projects.js';
import { users } from './users.js';

export const programmeCommitment = pgTable(
  'programme_commitment',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    id: uuid('id').notNull(),
    /** A Monday. */
    weekStart: date('week_start').notNull(),
    activityId: uuid('activity_id').notNull(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar'),
    /** The company that commits; it need not have a login. */
    companyOrgId: uuid('company_org_id').notNull(),
    note: text('note'),
    /** Null while nobody has said. */
    isDone: boolean('is_done'),
    reason: text('reason'),
    /** The company that wrote it down: its own, or the programme's owner for another. */
    recordedByOrgId: uuid('recorded_by_org_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    markedBy: uuid('marked_by'),
    markedAt: timestamp('marked_at', { withTimezone: true }),
    /** The answers given before the present one: the audit chain holds their hashes only. */
    earlierAnswers: jsonb('earlier_answers').notNull().default([]),
  },
  (table) => [
    primaryKey({
      name: 'programme_commitment_pk',
      columns: [table.tenantId, table.projectId, table.id],
    }),
    unique('programme_commitment_once_uq').on(
      table.tenantId,
      table.projectId,
      table.weekStart,
      table.activityId,
      table.companyOrgId,
    ),
    foreignKey({
      name: 'programme_commitment_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_commitment_company_fk',
      columns: [table.tenantId, table.companyOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_commitment_recorder_fk',
      columns: [table.tenantId, table.recordedByOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_commitment_author_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_commitment_marker_fk',
      columns: [table.tenantId, table.markedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('programme_commitment_monday', sql`extract(isodow from ${table.weekStart}) = 1`),
    check(
      'programme_commitment_reason',
      sql`(${table.isDone} is false) = (${table.reason} is not null)`,
    ),
    check(
      'programme_commitment_marked',
      sql`(${table.isDone} is null) = (${table.markedBy} is null) and (${table.isDone} is null) = (${table.markedAt} is null)`,
    ),
    projectScopePolicy(table),
    companyRowsPolicy(table.companyOrgId),
    ...recorderPolicies(table.companyOrgId, table.recordedByOrgId),
  ],
).enableRLS();
