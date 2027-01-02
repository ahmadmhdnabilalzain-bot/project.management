import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentPartyOrgId, currentProjectId } from '../database/schema/current-scope.js';
import { currentTenantId } from '../database/schema/current-tenant.js';
import { organisations } from '../database/schema/organisations.js';
import { projects } from '../database/schema/projects.js';
import { tenants } from '../database/schema/tenants.js';
import { APP_ROLE, GRANT_DEFINER_ROLE, GRANT_ROLES } from './grant-roles.js';

/**
 * Which organisation may see which record of a GRT table (ADR-0005 Amendment 2, section 4).
 *
 * The table is class WSH: every party that takes part in the project (active or suspended, with a
 * login) can read the rows, because a grant is access metadata and holds no record content. `pm_app` holds SELECT only. Rows are written only by the
 * SECURITY DEFINER functions `pm_grants.grant_record_access` and `pm_grants.revoke_record_access`,
 * which run as the NOLOGIN role `pm_grant_definer`. That role does not own this table, so the
 * three definer policies below (one per command, tenant and project only) bind it.
 *
 * `record_id` is deliberately not a foreign key: it points into whichever GRT table `record_type`
 * names. The definer functions check that the record exists before they write a grant.
 */
export const recordPartyGrant = pgTable(
  'record_party_grant',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    /** The grantee, an organisation of the host tenant. */
    orgId: uuid('org_id').notNull(),
    grantRole: text('grant_role').notNull(),
    /** The organisation that made the grant (`app.party_org_id` of the caller). For troubleshooting and the audit trail. */
    grantedByOrgId: uuid('granted_by_org_id').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      primaryKey({
        name: 'record_party_grant_pk',
        columns: [table.tenantId, table.projectId, table.recordType, table.recordId, table.orgId],
      }),
      // The semi-join every GRT policy runs, ordered by the grantee.
      index('record_party_grant_org_idx').on(
        table.tenantId,
        table.orgId,
        table.recordType,
        table.recordId,
      ),
      // Attendance events are many per company: their list walks one company's grants newest
      // first and stops at the page (their ids sort by device time).
      index('record_party_grant_attendance_idx')
        .on(table.tenantId, table.projectId, table.orgId, table.recordId)
        .where(sql`${table.recordType} = 'attendance_event'`),
      foreignKey({
        name: 'record_party_grant_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'record_party_grant_org_fk',
        columns: [table.tenantId, table.orgId],
        foreignColumns: [organisations.tenantId, organisations.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'record_party_grant_granted_by_org_fk',
        columns: [table.tenantId, table.grantedByOrgId],
        foreignColumns: [organisations.tenantId, organisations.id],
      }).onDelete('restrict'),
      check(
        'record_party_grant_role_valid',
        sql`${table.grantRole} in (${sql.raw(GRANT_ROLES.map((role) => `'${role}'`).join(', '))})`,
      ),
      check(
        'record_party_grant_record_type_valid',
        sql`${table.recordType} ~ '^[a-z][a-z0-9_]{0,62}$'`,
      ),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: APP_ROLE,
        using: scope,
        withCheck: scope,
      }),
      // Only a party that takes part reads grants, and so reads any GRT record (see the P-GRT draft).
      pgPolicy('grant_live_reader', {
        as: 'restrictive',
        for: 'select',
        to: APP_ROLE,
        using: sql`exists (select 1 from participants p where p.tenant_id = ${currentTenantId} and p.project_id = ${currentProjectId} and p.organisation_id = ${currentPartyOrgId} and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)`,
      }),
      // An attendance grant says which company had somebody at a gate, and its record id starts
      // with the time of the swipe: only the grantee itself reads it (named-people privacy section 4).
      pgPolicy('grant_own_attendance', {
        as: 'restrictive',
        for: 'select',
        to: APP_ROLE,
        using: sql`case when ${table.recordType} = 'attendance_event' then ${table.orgId} = ${currentPartyOrgId} else true end`,
      }),
      // The attendance functions ask whether the calling company is granted an event and its
      // correction (M10-3a). Read only, through column grants of ids.
      pgPolicy('roster_definer_read', {
        for: 'select',
        to: pgRole('pm_roster_definer').existing(),
        using: scope,
      }),
      // The work-item functions ask whether the calling company reads a step (workflow integrity).
      pgPolicy('workflow_definer_select', {
        for: 'select',
        to: pgRole('pm_workflow_definer').existing(),
        using: scope,
      }),
      pgPolicy('grant_definer_select', {
        for: 'select',
        to: GRANT_DEFINER_ROLE,
        using: scope,
      }),
      pgPolicy('grant_definer_insert', {
        for: 'insert',
        to: GRANT_DEFINER_ROLE,
        withCheck: scope,
      }),
      pgPolicy('grant_definer_delete', {
        for: 'delete',
        to: GRANT_DEFINER_ROLE,
        using: scope,
      }),
    ];
  },
).enableRLS();
