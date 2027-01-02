import { PTW_STORED_STATUSES, PTW_TYPE_KEYS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';
import { users } from './users.js';

/**
 * Permits to work (design `docs/design/04-hse-core.md` §2.2). All tables are class WSH but the
 * team list, which names people and is PRV: only the company that holds the permit reads it. No
 * column holds money.
 */
const instant = (name: string) => timestamp(name, { withTimezone: true });

export interface Scoped {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

export const tenantProjectScope = (table: Scoped) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  return pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: scope,
    withCheck: scope,
  });
};

export const ptwPermits = pgTable(
  'ptw_permits',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    typeKey: text('type_key').notNull(),
    typeVersion: integer('type_version').notNull(),
    locationNodeId: uuid('location_node_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    description: text('description').notNull(),
    lang: text('lang').notNull(),
    validFrom: instant('valid_from').notNull(),
    validTo: instant('valid_to').notNull(),
    status: text('status').notNull().default('requested'),
    holderUserId: uuid('holder_user_id'),
    issuerUserId: uuid('issuer_user_id'),
    authoriserUserId: uuid('authoriser_user_id'),
    /** Attachment ids of this permit by the part they play (`PTW_FILE_ROLES`). */
    files: jsonb('files').$type<Record<string, string>>().notNull().default({}),
    /**
     * The parts the listed team plays, without anybody's name: what lets another company's lift
     * of a stop run the checks while the team itself stays with the holder.
     */
    teamRoles: text('team_roles').array().notNull().default([]),
    inductionAttested: boolean('induction_attested').notNull().default(false),
    rejectedReason: text('rejected_reason'),
    suspendedReason: text('suspended_reason'),
    suspendedBy: uuid('suspended_by'),
    /** The company that stopped the work: it decides who lifts the stop. */
    suspendedOrgId: uuid('suspended_org_id'),
    suspendedAt: instant('suspended_at'),
    /**
     * The stop is a consultant's or the client side's, so the permit's end does not lift it. Only
     * the database writes it (`ptw_permit_stop_marks`).
     */
    stopStands: boolean('stop_stands').notNull().default(false),
    /** A period asked for and not yet approved. Approval, a stop and closing clear it. */
    renewalRequestedTo: instant('renewal_requested_to'),
    renewalRequestedBy: uuid('renewal_requested_by'),
    renewalRequestedAt: instant('renewal_requested_at'),
    handbackNote: text('handback_note'),
    closedBy: uuid('closed_by'),
    closedAt: instant('closed_at'),
    workflowInstanceId: uuid('workflow_instance_id'),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by'),
    createdAt: instant('created_at').notNull().defaultNow(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('ptw_permits_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('ptw_permits_owner_uq').on(table.tenantId, table.projectId, table.id, table.ownerOrgId),
    unique('ptw_permits_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('ptw_permits_list_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    index('ptw_permits_place_idx').on(
      table.tenantId,
      table.projectId,
      table.locationNodeId,
      table.status,
    ),
    index('ptw_permits_wbs_idx').on(table.tenantId, table.projectId, table.wbsNodeId),
    index('ptw_permits_end_idx')
      .on(table.validTo, table.id)
      .where(sql`status not in ('expired', 'closed')`),
    foreignKey({
      name: 'ptw_permits_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_permits_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_permits_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_permits_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_permits_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ptw_permits_holder_fk',
      columns: [table.tenantId, table.holderUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ptw_permits_issuer_fk',
      columns: [table.tenantId, table.issuerUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ptw_permits_authoriser_fk',
      columns: [table.tenantId, table.authoriserUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('ptw_permits_type_valid', inList(table.typeKey, PTW_TYPE_KEYS)),
    check('ptw_permits_status_valid', inList(table.status, PTW_STORED_STATUSES)),
    check('ptw_permits_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check('ptw_permits_window_ordered', sql`${table.validTo} > ${table.validFrom}`),
    // Four eyes (spec 04 §3.4): the issuer is not the holder, the authoriser is neither.
    check(
      'ptw_permits_issuer_is_not_holder',
      sql`${table.issuerUserId} is null or (${table.issuerUserId} is distinct from ${table.holderUserId} and ${table.issuerUserId} <> ${table.createdBy})`,
    ),
    check(
      'ptw_permits_authoriser_is_third',
      sql`${table.authoriserUserId} is null or (${table.authoriserUserId} is distinct from ${table.holderUserId} and ${table.authoriserUserId} is distinct from ${table.issuerUserId} and ${table.authoriserUserId} <> ${table.createdBy})`,
    ),
    check(
      'ptw_permits_standing_is_suspended',
      sql`not ${table.stopStands} or ${table.status} = 'suspended'`,
    ),
    check(
      'ptw_permits_suspension_whole',
      sql`num_nonnulls(${table.suspendedReason}, ${table.suspendedBy}, ${table.suspendedOrgId}, ${table.suspendedAt}) in (0, 4)`,
    ),
    check(
      'ptw_permits_renewal_request_whole',
      sql`num_nonnulls(${table.renewalRequestedTo}, ${table.renewalRequestedBy}, ${table.renewalRequestedAt}) in (0, 3)`,
    ),
    check(
      'ptw_permits_closed_has_record',
      sql`(${table.status} = 'closed') = (num_nonnulls(${table.handbackNote}, ${table.closedBy}, ${table.closedAt}) = 3)`,
    ),
    // The expiry sweep lists the permits that ended, across companies, with ids and the end only.
    pgPolicy('ptw_expiry_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} not in ('expired', 'closed')`,
    }),
    tenantProjectScope(table),
  ],
).enableRLS();
