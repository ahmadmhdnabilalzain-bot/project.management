import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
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
import {
  EVIDENCE_KINDS,
  OBTAINER_PARTY_TYPES,
  type Predicate,
  REQUIREMENT_KINDS,
  REQUIREMENT_STAGES,
  REQUIREMENT_STATUSES,
  STAGE_GATES,
} from '@pm/rules';
import { currentProjectId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { projects } from '../../platform/database/schema/projects.js';
import { tenants } from '../../platform/database/schema/tenants.js';

export const REQUIREMENT_ORIGINS = ['rule_pack', 'tenant'] as const;
export const REQUIREMENT_APPLICABILITIES = ['applies', 'not_applicable', 'unanswered'] as const;
export const REQUIREMENT_DECISIONS = ['open', 'waived', 'withdrawn'] as const;

/** SQL `col in ('a', 'b')` for a constant list from code, never user input. */
const oneOf = (column: unknown, values: readonly string[]) =>
  sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`;

/**
 * One row per authority requirement of a project (authority design §2.4). Class WSH: visible to
 * every project member, no amount, no CON id. The generator writes the rule-pack rows; a person
 * changes only the answers (`applicability`, `obtained_by_*`, later the waiver).
 *
 * A row copies the entry's title, kind and dates-free fields and the ADR-0006 pin (`pack_*`), so a
 * later rule change never renames or moves an issued record. The generator never deletes: an entry
 * that leaves the pack sets `decision = 'withdrawn'` (nothing attached) or `rule_withdrawn_on`.
 *
 * Not here yet (later slices add them with the code that writes them): the waiver columns (AA-3),
 * `accepted_*` (AA-2) and `permit_id` (AA-2).
 */
export const authorityRequirements = pgTable(
  'authority_requirements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    /** `ARQ-<project code>-<seq>` from `NumberingService` (leader ruling R8). */
    ref: text('ref').notNull(),
    seq: integer('seq').notNull(),
    /** The rule slug, or `tenant.<slug>` for a tenant's private requirement. */
    requirementKey: text('requirement_key').notNull(),
    origin: text('origin').notNull(),
    titleEn: text('title_en').notNull(),
    titleAr: text('title_ar'),
    authorityKey: text('authority_key').notNull(),
    serviceKey: text('service_key'),
    kind: text('kind').notNull(),
    evidenceKind: text('evidence_kind').notNull(),
    stage: text('stage').notNull(),
    /** Null means tracked only: the item gates nothing. */
    gateKey: text('gate_key'),
    ruleStatus: text('rule_status').notNull(),
    referenceRequired: boolean('reference_required').notNull(),
    needsAcceptance: boolean('needs_acceptance').notNull(),
    validityMonths: integer('validity_months'),
    dependsOnKeys: text('depends_on_keys')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The entry's predicates, copied with its pin. A rerun judges the row by these. */
    appliesWhen: jsonb('applies_when').$type<readonly Predicate[]>().notNull(),
    applicability: text('applicability').notNull(),
    applicabilityReason: text('applicability_reason'),
    applicabilityBy: uuid('applicability_by'),
    obtainedByPartyType: text('obtained_by_party_type').notNull(),
    /** Who else the rule lets obtain it, copied with its pin. */
    obtainedByAllowed: text('obtained_by_allowed')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Null means unassigned: none, or several, organisations of the party type (the host picks). */
    obtainedByOrgId: uuid('obtained_by_org_id'),
    obtainedByReason: text('obtained_by_reason'),
    decision: text('decision').notNull().default('open'),
    /** The source the rule cites, copied with the title. Unverified until a person checked it. */
    sourceTitle: text('source_title'),
    sourceUrl: text('source_url'),
    sourceVerified: boolean('source_verified').notNull().default(false),
    /** The open or decided waiver: the reason as asked, the engine instance, then who approved. */
    waiverReason: text('waiver_reason'),
    waiverRequestedBy: uuid('waiver_requested_by'),
    waiverRequestedByOrgId: uuid('waiver_requested_by_org_id'),
    waiverInstanceId: uuid('waiver_instance_id'),
    waivedAt: timestamp('waived_at', { withTimezone: true }),
    waivedBy: uuid('waived_by'),
    /** Set when a later pack removes the entry but evidence exists: the row stays, flagged. */
    ruleWithdrawnOn: date('rule_withdrawn_on', { mode: 'string' }),
    packId: text('pack_id'),
    packVersion: text('pack_version'),
    packContentHash: text('pack_content_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
    /** Optimistic concurrency (R2). The `bump_row_version` trigger grows it on every update. */
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    foreignKey({
      name: 'authority_requirements_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_requirements_obtained_by_org_fk',
      columns: [table.tenantId, table.obtainedByOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    unique('authority_requirements_key_uq').on(
      table.tenantId,
      table.projectId,
      table.requirementKey,
    ),
    // The target of the composite foreign keys of the child tables.
    unique('authority_requirements_tenant_project_id_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    unique('authority_requirements_ref_uq').on(table.tenantId, table.projectId, table.ref),
    unique('authority_requirements_seq_uq').on(table.tenantId, table.projectId, table.seq),
    index('authority_requirements_stage_idx').on(table.tenantId, table.projectId, table.stage),
    index('authority_requirements_gate_idx').on(table.tenantId, table.projectId, table.gateKey),
    index('authority_requirements_obtained_by_org_idx').on(table.tenantId, table.obtainedByOrgId),
    check('authority_requirements_origin_valid', oneOf(table.origin, REQUIREMENT_ORIGINS)),
    check('authority_requirements_kind_valid', oneOf(table.kind, REQUIREMENT_KINDS)),
    check('authority_requirements_evidence_kind_valid', oneOf(table.evidenceKind, EVIDENCE_KINDS)),
    check('authority_requirements_stage_valid', oneOf(table.stage, REQUIREMENT_STAGES)),
    check(
      'authority_requirements_gate_valid',
      sql`${table.gateKey} is null or ${oneOf(table.gateKey, STAGE_GATES)}`,
    ),
    check(
      'authority_requirements_rule_status_valid',
      oneOf(table.ruleStatus, REQUIREMENT_STATUSES),
    ),
    check(
      'authority_requirements_applicability_valid',
      oneOf(table.applicability, REQUIREMENT_APPLICABILITIES),
    ),
    check('authority_requirements_decision_valid', oneOf(table.decision, REQUIREMENT_DECISIONS)),
    check(
      'authority_requirements_waiver_recorded',
      sql`${table.decision} <> 'waived' or (${table.waivedAt} is not null and ${table.waivedBy} is not null and ${table.waiverReason} is not null)`,
    ),
    check(
      'authority_requirements_obtained_by_party_type_valid',
      oneOf(table.obtainedByPartyType, OBTAINER_PARTY_TYPES),
    ),
    check(
      'authority_requirements_validity_positive',
      sql`${table.validityMonths} is null or ${table.validityMonths} > 0`,
    ),
    check(
      'authority_requirements_key_format',
      sql`${table.requirementKey} ~ '^(tenant\\.)?[a-z][a-z0-9_]*$'`,
    ),
    // A rule-pack row always carries its pin and a tenant row never does (design §2.1, ADR-0006).
    check(
      'authority_requirements_pin_matches_origin',
      sql`(${table.origin} = 'rule_pack' and ${table.packId} is not null and ${table.packVersion} is not null and ${table.packContentHash} is not null)
        or (${table.origin} = 'tenant' and ${table.packId} is null and ${table.packVersion} is null and ${table.packContentHash} is null)`,
    ),
    check(
      'authority_requirements_pack_hash_format',
      sql`${table.packContentHash} is null or ${table.packContentHash} ~ '^sha256:[0-9a-f]{64}$'`,
    ),
    check('authority_requirements_row_version_positive', sql`${table.rowVersion} >= 1`),
    check('authority_requirements_seq_positive', sql`${table.seq} >= 1`),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

export type AuthorityRequirementRow = typeof authorityRequirements.$inferSelect;
export type NewAuthorityRequirementRow = typeof authorityRequirements.$inferInsert;
