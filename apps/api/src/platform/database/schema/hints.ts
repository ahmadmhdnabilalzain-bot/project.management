import { sql } from 'drizzle-orm';
import {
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
import { foreignKey } from 'drizzle-orm/pg-core';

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
