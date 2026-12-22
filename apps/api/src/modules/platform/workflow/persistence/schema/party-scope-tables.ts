import {
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn } from '../../../../../platform/database/schema/common.js';
import { projects } from '../../../../../platform/database/schema/projects.js';
import { tenantProjectScope } from './scope.js';

/**
 * The grant table the GRT class policy reads (ADR-0005 Amendment 2).
 *
 * PROVISIONAL (registered as such in the table-class registry): `platform/grants` replaces it. It is
 * WSH and read-only for the runtime role. Its CON counterpart, `contract_party`, is in
 * `modules/contracts`.
 */

/** An organisation holds a grant on one record (GRT). */
export const recordPartyGrant = pgTable(
  'record_party_grant',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    partyOrgId: uuid('party_org_id').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('record_party_grant_uq').on(
      table.tenantId,
      table.recordType,
      table.recordId,
      table.partyOrgId,
    ),
    index('record_party_grant_org_idx').on(table.tenantId, table.partyOrgId),
    foreignKey({
      name: 'record_party_grant_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
  ],
).enableRLS();
