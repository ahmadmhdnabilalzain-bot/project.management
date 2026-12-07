import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, envelopeColumns, inList, tenantIdColumn, tenantPolicy } from './common.js';
import { organisations } from './organisations.js';
import { projects } from './projects.js';
import { PARTICIPANT_STATUSES, PARTY_TYPES } from './tenancy-enums.js';
import { users } from './users.js';

/**
 * An organisation's place on one project, with a party type (spec 01 §4.2
 * `participant`, §5.5 lifecycle). R-22: at most one row per project,
 * organisation and party type.
 */
export const participants = pgTable(
  'participants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    partyType: text('party_type').notNull(),
    status: text('status').notNull().default('invited'),
    invitedBy: uuid('invited_by'),
    contractReference: text('contract_reference'),
    ...actorColumns(),
    ...envelopeColumns(),
  },
  (table) => [
    unique('participants_tenant_id_id_unique').on(table.tenantId, table.id),
    // Lets project_members prove its project equals its participant's project.
    unique('participants_tenant_id_project_id_id_unique').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    // R-22, live rows only: a removed (or soft-deleted) participant keeps its history and may be re-invited.
    uniqueIndex('participants_project_organisation_party_live_unique')
      .on(table.tenantId, table.projectId, table.organisationId, table.partyType)
      .where(sql`${table.status} <> 'removed' and ${table.deletedAt} is null`),
    index('participants_tenant_id_idx').on(table.tenantId),
    index('participants_organisation_idx').on(table.tenantId, table.organisationId),
    foreignKey({
      name: 'participants_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'participants_organisation_fk',
      columns: [table.tenantId, table.organisationId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'participants_invited_by_fk',
      columns: [table.tenantId, table.invitedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    ...actorForeignKeys(table, 'participants'),
    check('participants_party_type_valid', inList(table.partyType, PARTY_TYPES)),
    check('participants_status_valid', inList(table.status, PARTICIPANT_STATUSES)),
    check(
      'participants_contract_reference_not_blank',
      sql`${table.contractReference} is null or length(btrim(${table.contractReference})) > 0`,
    ),
    check('participants_version_positive', sql`${table.version} >= 1`),
    tenantPolicy(table),
  ],
).enableRLS();
