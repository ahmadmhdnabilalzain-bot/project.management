/** The role of `hse_record_incident_person`, and what it may read: its own tenant and project. */
import { type AnyColumn, sql } from 'drizzle-orm';
import { pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';

export const hseDefinerRole = pgRole('pm_hse').existing();

export const definerScope = (table: { tenantId: AnyColumn; projectId: AnyColumn }) =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

export const definerReads = (table: { tenantId: AnyColumn; projectId: AnyColumn }) =>
  pgPolicy('hse_definer_select', {
    for: 'select',
    to: hseDefinerRole,
    using: definerScope(table),
  });
