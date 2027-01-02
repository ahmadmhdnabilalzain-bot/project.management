import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { actorColumns, envelopeColumns, inList, tenantIdColumn, tenantPolicy } from './common.js';
import { organisations } from './organisations.js';
import { projects } from './projects.js';
import {
  ACCESS_MODES,
  AUTHORITY_KINDS,
  DESIGN_SPECIALISMS,
  HOST_PARTY_TYPES,
  PARTICIPANT_STATUSES,
  RECORD_ONLY_TYPES,
  PARTY_TYPE_CLASS,
  PARTY_TYPE_TIER,
  PARTY_TYPES,
  TRADE_SPECIALISMS,
  USER_ONLY_TYPES,
} from './tenancy-enums.js';
import { users } from './users.js';

const pmWorkflowDefiner = pgRole('pm_workflow_definer').existing();
const pmChat = pgRole('pm_chat').existing();

const quoted = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ');

/**
 * `CASE party_type WHEN ... END` over a type-to-value table. The CHECK on
 * `party_type` keeps it total, and the generated column is NOT NULL, so a type
 * with no entry fails the insert instead of getting a default.
 */
const caseOver = (table: Readonly<Record<string, string>>): ReturnType<typeof sql.raw> =>
  sql.raw(
    `case "party_type" ${Object.entries(table)
      .map(([type, value]) => `when '${type}' then '${value}'`)
      .join(' ')} end`,
  );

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
    /** Derived from `party_type`, never written (spec 01 R-55). */
    partyClass: text('party_class').notNull().generatedAlwaysAs(caseOver(PARTY_TYPE_CLASS)),
    /** Derived from `party_type`, never written (spec 01 §3.7). */
    tier: text('tier').notNull().generatedAlwaysAs(caseOver(PARTY_TYPE_TIER)),
    /** `record_only`: no project member, no login (spec 01 R-62). */
    accessMode: text('access_mode').notNull().default('user'),
    specialism: text('specialism'),
    authorityKind: text('authority_kind'),
    status: text('status').notNull().default('invited'),
    /** Why the host last suspended the company or took it back. */
    statusReason: text('status_reason'),
    /** Shared by the parts one suspension stopped, so that its end brings back exactly those. */
    suspensionId: uuid('suspension_id'),
    invitedBy: uuid('invited_by'),
    contractReference: text('contract_reference'),
    /**
     * The organisation's code on this project, printed in document numbers. One per organisation,
     * unique in the project; the database proposes one when none is given ('' is never stored).
     */
    shortCode: text('short_code').notNull().default(''),
    /** Set with the first number that prints the code; from then on the code cannot change. */
    shortCodeUsedAt: timestamp('short_code_used_at', { withTimezone: true }),
    /**
     * The participant the project is hosted by (L-043). Set when the project is created and
     * never changed: a trigger refuses it for every role.
     */
    isHost: boolean('is_host').notNull().default(false),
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
    // Lets project_members prove its participant is not record-only (R-62).
    unique('participants_tenant_id_id_access_mode_unique').on(
      table.tenantId,
      table.id,
      table.accessMode,
    ),
    // R-22 as spec 01 words it: one organisation may hold several appointments on a project (a design
    // sub-consultant per specialism, an authority per kind), never the same appointment twice. Live rows
    // only: a removed (or soft-deleted) participant keeps its history and may be re-invited.
    uniqueIndex('participants_project_organisation_party_live_unique')
      .on(
        table.tenantId,
        table.projectId,
        table.organisationId,
        table.partyType,
        sql`coalesce(${table.specialism}, '')`,
        sql`coalesce(${table.authorityKind}, '')`,
      )
      .where(sql`${table.status} <> 'removed' and ${table.deletedAt} is null`),
    uniqueIndex('participants_project_host_unique')
      .on(table.tenantId, table.projectId)
      .where(sql`${table.isHost}`),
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
    check(
      'participants_status_reason_not_blank',
      sql`${table.statusReason} is null or length(btrim(${table.statusReason})) > 0`,
    ),
    check(
      'participants_suspension_only_while_suspended',
      sql`${table.suspensionId} is null or ${table.status} = 'suspended'`,
    ),
    check('participants_party_type_valid', inList(table.partyType, PARTY_TYPES)),
    check('participants_access_mode_valid', inList(table.accessMode, ACCESS_MODES)),
    // The catalogue's access modes per type (PARTIES.md section 2): authorities, master developers and FM
    // operators never log in (L-040, L-042), types with people who log in are never record-only, and the
    // types that are record-only in R1 and gain a login later take either mode.
    check(
      'participants_access_mode_by_type',
      sql`(${table.partyType} in (${sql.raw(quoted(RECORD_ONLY_TYPES))}) and ${table.accessMode} = 'record_only') or (${table.partyType} in (${sql.raw(quoted(USER_ONLY_TYPES))}) and ${table.accessMode} = 'user') or ${table.partyType} not in (${sql.raw(quoted([...RECORD_ONLY_TYPES, ...USER_ONLY_TYPES]))})`,
    ),
    check(
      'participants_specialism_valid',
      sql`${table.specialism} is null or (${table.partyType} = 'design_subconsultant' and ${table.specialism} in (${sql.raw(quoted(DESIGN_SPECIALISMS))})) or (${table.partyType} in ('nominated_subcontractor', 'domestic_subcontractor') and ${table.specialism} in (${sql.raw(quoted(TRADE_SPECIALISMS))}))`,
    ),
    check(
      'participants_authority_kind_valid',
      sql`${table.authorityKind} is null or (${table.partyType} = 'authority' and ${table.authorityKind} in (${sql.raw(quoted(AUTHORITY_KINDS))}))`,
    ),
    check(
      'participants_host_party_type',
      sql`not ${table.isHost} or ${table.partyType} in (${sql.raw(quoted(HOST_PARTY_TYPES))})`,
    ),
    check('participants_status_valid', inList(table.status, PARTICIPANT_STATUSES)),
    check(
      'participants_contract_reference_not_blank',
      sql`${table.contractReference} is null or length(btrim(${table.contractReference})) > 0`,
    ),
    check('participants_short_code_shape', sql`${table.shortCode} ~ '^[A-Z0-9]{2,6}$'`),
    check('participants_version_positive', sql`${table.version} >= 1`),
    tenantPolicy(table),
    // RULINGS §3: the work-item functions see the participants of the bound tenant and project only.
    pgPolicy('workflow_definer_scope', {
      as: 'permissive',
      for: 'select',
      to: pmWorkflowDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    // ADR-0020: the chat reach trigger reads the party of the people it admits (R10).
    pgPolicy('participants_pm_chat_read', {
      as: 'permissive',
      for: 'select',
      to: pmChat,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
