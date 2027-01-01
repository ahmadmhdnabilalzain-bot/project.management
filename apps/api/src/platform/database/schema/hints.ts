import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { CodeBasisEntryInput } from '@pm/contracts';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';

/** The codes a project is built to (design `docs/design/ai-review-hints.md` §3.3). */
export const projectCodeBasis = pgTable(
  'project_code_basis',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    entries: jsonb('entries').$type<CodeBasisEntryInput[]>().notNull().default([]),
    ...actorColumns(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      primaryKey({ name: 'project_code_basis_pk', columns: [table.tenantId, table.projectId] }),
      foreignKey({
        name: 'project_code_basis_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }),
      ...actorForeignKeys(table, 'project_code_basis'),
      pgPolicy('tenant_project_scope', { to: 'pm_app', using: scope, withCheck: scope }),
    ];
  },
).enableRLS();

/** The hint switch of a project, with who confirmed the guest terms (design §5.2). */
export const aiHintProjectSettings = pgTable(
  'ai_hint_project_settings',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    guestTermsConfirmedBy: uuid('guest_terms_confirmed_by'),
    guestTermsConfirmedAt: timestamp('guest_terms_confirmed_at', { withTimezone: true }),
    ...actorColumns(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      primaryKey({
        name: 'ai_hint_project_settings_pk',
        columns: [table.tenantId, table.projectId],
      }),
      foreignKey({
        name: 'ai_hint_project_settings_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }),
      check(
        'ai_hint_project_settings_on_needs_terms',
        sql`not ${table.enabled} or (${table.guestTermsConfirmedBy} is not null and ${table.guestTermsConfirmedAt} is not null)`,
      ),
      ...actorForeignKeys(table, 'ai_hint_project_settings'),
      pgPolicy('tenant_project_scope', { to: 'pm_app', using: scope, withCheck: scope }),
    ];
  },
).enableRLS();
