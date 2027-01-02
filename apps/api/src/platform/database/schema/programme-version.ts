/**
 * Saved copies of the programme (design programme.md §4). Written once: the runtime role may insert
 * and read only. The activities are rows, each with its company, so that a later slice can limit
 * another contractor to its own in row security.
 */
import {
  date,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { organisations } from './organisations.js';
import { companyReadPolicy, ownerWritesPolicies } from './programme-company.js';
import { projectScopePolicy } from './progress-scope.js';
import { projects } from './projects.js';
import { users } from './users.js';

const scope = {
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
};

export const programmeVersion = pgTable(
  'programme_version',
  {
    ...scope,
    id: uuid('id').notNull(),
    number: integer('number').notNull(),
    /** The company that owned the programme when this was saved. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    name: text('name').notNull(),
    dataDate: date('data_date'),
    projectFinish: date('project_finish'),
    savedBy: uuid('saved_by').notNull(),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'programme_version_pk',
      columns: [table.tenantId, table.projectId, table.id],
    }),
    unique('programme_version_number_uq').on(table.tenantId, table.projectId, table.number),
    foreignKey({
      name: 'programme_version_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_version_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_version_author_fk',
      columns: [table.tenantId, table.savedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    projectScopePolicy(table),
    ...ownerWritesPolicies(),
  ],
).enableRLS();

/** An activity as it stood. No key to the activity itself: that one may be deleted later. */
export const programmeVersionActivity = pgTable(
  'programme_version_activity',
  {
    ...scope,
    versionId: uuid('version_id').notNull(),
    activityId: uuid('activity_id').notNull(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar'),
    responsibleOrgId: uuid('responsible_org_id'),
    earlyStart: date('early_start').notNull(),
    earlyFinish: date('early_finish').notNull(),
    totalFloatDays: integer('total_float_days'),
  },
  (table) => [
    primaryKey({
      name: 'programme_version_activity_pk',
      columns: [table.tenantId, table.projectId, table.versionId, table.activityId],
    }),
    foreignKey({
      name: 'programme_version_activity_version_fk',
      columns: [table.tenantId, table.projectId, table.versionId],
      foreignColumns: [programmeVersion.tenantId, programmeVersion.projectId, programmeVersion.id],
    }).onDelete('restrict'),
    projectScopePolicy(table),
    companyReadPolicy(table.responsibleOrgId),
    ...ownerWritesPolicies(),
  ],
).enableRLS();
