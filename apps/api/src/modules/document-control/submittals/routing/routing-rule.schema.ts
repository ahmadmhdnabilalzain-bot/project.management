/** Which consultant reviews a discipline on a project (design 02 §2.13.3, class WSH). */
import { sql } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../../platform/database/schema/actor-keys.js';
import { actorColumns, tenantIdColumn } from '../../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../../platform/database/schema/current-tenant.js';
import { participants } from '../../../../platform/database/schema/participants.js';
import { grtWritePolicies } from '../../../../platform/grants/grt-table.js';

export const reviewRoutingRules = pgTable(
  'review_routing_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    disciplineCode: text('discipline_code').notNull(),
    consultantParticipantId: uuid('consultant_participant_id').notNull(),
    /** A removed rule is switched off, so who set what stays on record. */
    active: boolean('active').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      unique('review_routing_rules_discipline_uq').on(
        table.tenantId,
        table.projectId,
        table.disciplineCode,
      ),
      foreignKey({
        name: 'review_routing_rules_participant_fk',
        columns: [table.tenantId, table.projectId, table.consultantParticipantId],
        foreignColumns: [participants.tenantId, participants.projectId, participants.id],
      }).onDelete('restrict'),
      ...actorForeignKeys(table, 'review_routing_rules'),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      // A suspended company keeps reading the rules and writes none, whatever the routes do.
      ...grtWritePolicies(),
    ];
  },
).enableRLS();
