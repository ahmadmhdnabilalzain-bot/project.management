import { FORM_VERSION_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  actorColumns,
  inList,
  tenantIdColumn,
  tenantPolicy,
} from '../../../../platform/database/schema/common.js';
import { organisations } from '../../../../platform/database/schema/organisations.js';
import { projects } from '../../../../platform/database/schema/projects.js';

/** `system` definitions are shipped as code and copied into each tenant; `tenant` ones are authored. */
export const FORM_DEFINITION_ORIGINS = ['system', 'tenant'] as const;
/** A version is born published. It can only be retired or revoked (design §2.3). */
export { FORM_VERSION_STATUSES };

/** Largest stored document. The publish lint limits the authored JSON to 256 KiB; jsonb text is longer. */
const MAX_DOCUMENT_BYTES = 524_288;
const MAX_REASON_CHARS = 500;

const at = (name: string) => timestamp(name, { withTimezone: true });
const rowVersion = () => integer('row_version').notNull().default(1);

/** The logical form (a "form template" in spec 01): a stable key that versions belong to. */
export const formDefinition = pgTable(
  'form_definition',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    /** The organisation whose template it is. Who may manage it is the service's to decide. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    /**
     * Whether the owner is the host organisation: its templates serve every project, another
     * organisation's only the projects it takes part in. No table names the host, so the
     * service records it from the creator.
     */
    ownerIsHost: boolean('owner_is_host').notNull(),
    key: text('key').notNull(),
    kind: text('kind').notNull(),
    origin: text('origin', { enum: FORM_DEFINITION_ORIGINS }).notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    rowVersion: rowVersion(),
    ...actorColumns(),
  },
  (table) => [
    unique('form_definition_key_uq').on(table.tenantId, table.key),
    // Target of same-tenant composite foreign keys: foreign key checks bypass RLS.
    unique('form_definition_tenant_id_uq').on(table.tenantId, table.id),
    index('form_definition_owner_idx').on(table.tenantId, table.ownerOrgId),
    foreignKey({
      name: 'form_definition_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    check('form_definition_key_valid', sql`${table.key} ~ '^[a-z][a-z0-9_.]{0,63}$'`),
    check('form_definition_kind_valid', sql`${table.kind} ~ '^[a-z][a-z0-9_]{0,63}$'`),
    check('form_definition_origin_valid', inList(table.origin, FORM_DEFINITION_ORIGINS)),
    check('form_definition_row_version_positive', sql`${table.rowVersion} >= 1`),
    tenantPolicy(table),
  ],
).enableRLS();

/**
 * A published definition document. No `project_id` means it serves every project of the tenant;
 * one means it overrides the tenant version in that project. Immutable: a trigger of migration
 * M18-3a lets only the status columns change, and only forward.
 */
export const formVersion = pgTable(
  'form_version',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    definitionId: uuid('definition_id').notNull(),
    projectId: uuid('project_id'),
    /** Gap-free per definition and scope, taken from `form_version_counter`. */
    number: integer('number').notNull(),
    status: text('status', { enum: FORM_VERSION_STATUSES }).notNull().default('published'),
    document: jsonb('document').notNull(),
    documentSha256: text('document_sha256').notNull(),
    dslSchema: integer('dsl_schema').notNull(),
    derivedFromVersionId: uuid('derived_from_version_id'),
    /** The release of a shipped definition, so that seeding it twice adds nothing. */
    seedVersion: integer('seed_version'),
    publishedAt: at('published_at').notNull().defaultNow(),
    publishedBy: uuid('published_by'),
    retiredAt: at('retired_at'),
    retiredBy: uuid('retired_by'),
    revokedAt: at('revoked_at'),
    revokedBy: uuid('revoked_by'),
    statusReason: text('status_reason'),
  },
  (table) => [
    unique('form_version_number_uq')
      .on(table.tenantId, table.definitionId, table.projectId, table.number)
      .nullsNotDistinct(),
    unique('form_version_tenant_definition_id_uq').on(table.tenantId, table.definitionId, table.id),
    // Target of the foreign key of a record that keeps only the version.
    unique('form_version_tenant_id_uq').on(table.tenantId, table.id),
    uniqueIndex('form_version_seed_uq')
      .on(table.tenantId, table.definitionId, table.seedVersion)
      .where(sql`${table.seedVersion} is not null`),
    index('form_version_project_idx').on(table.tenantId, table.projectId),
    foreignKey({
      name: 'form_version_definition_fk',
      columns: [table.tenantId, table.definitionId],
      foreignColumns: [formDefinition.tenantId, formDefinition.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'form_version_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'form_version_derived_fk',
      columns: [table.tenantId, table.definitionId, table.derivedFromVersionId],
      foreignColumns: [table.tenantId, table.definitionId, table.id],
    }).onDelete('restrict'),
    check('form_version_number_positive', sql`${table.number} >= 1`),
    check('form_version_status_valid', inList(table.status, FORM_VERSION_STATUSES)),
    check('form_version_dsl_schema_positive', sql`${table.dslSchema} >= 1`),
    check('form_version_seed_version_positive', sql`${table.seedVersion} >= 1`),
    check('form_version_hash_valid', sql`${table.documentSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      'form_version_document_size',
      sql`octet_length(${table.document}::text) <= ${sql.raw(String(MAX_DOCUMENT_BYTES))}`,
    ),
    check(
      'form_version_reason_length',
      sql`char_length(${table.statusReason}) between 1 and ${sql.raw(String(MAX_REASON_CHARS))}`,
    ),
    check(
      'form_version_retired_recorded',
      sql`(${table.retiredAt} is null) = (${table.retiredBy} is null) and (${table.status} <> 'retired' or ${table.retiredAt} is not null)`,
    ),
    check(
      'form_version_revoked_recorded',
      sql`(${table.status} = 'revoked') = (${table.revokedAt} is not null) and (${table.status} = 'revoked') = (${table.revokedBy} is not null) and (${table.status} <> 'revoked' or ${table.statusReason} is not null)`,
    ),
    tenantPolicy(table),
  ],
).enableRLS();

/**
 * The mutable working copy of a definition: one for the tenant and one for each project that is
 * preparing an override. Never referenced by a submission.
 */
export const formVersionDraft = pgTable(
  'form_version_draft',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    definitionId: uuid('definition_id').notNull(),
    projectId: uuid('project_id'),
    document: jsonb('document').notNull(),
    derivedFromVersionId: uuid('derived_from_version_id'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    rowVersion: rowVersion(),
    ...actorColumns(),
  },
  (table) => [
    unique('form_version_draft_scope_uq')
      .on(table.tenantId, table.definitionId, table.projectId)
      .nullsNotDistinct(),
    index('form_version_draft_project_idx').on(table.tenantId, table.projectId),
    foreignKey({
      name: 'form_version_draft_definition_fk',
      columns: [table.tenantId, table.definitionId],
      foreignColumns: [formDefinition.tenantId, formDefinition.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'form_version_draft_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'form_version_draft_derived_fk',
      columns: [table.tenantId, table.definitionId, table.derivedFromVersionId],
      foreignColumns: [formVersion.tenantId, formVersion.definitionId, formVersion.id],
    }).onDelete('restrict'),
    check(
      'form_version_draft_document_size',
      sql`octet_length(${table.document}::text) <= ${sql.raw(String(MAX_DOCUMENT_BYTES))}`,
    ),
    check('form_version_draft_row_version_positive', sql`${table.rowVersion} >= 1`),
    tenantPolicy(table),
  ],
).enableRLS();

/** The next version number of a definition in one scope, taken under its row lock at publish. */
export const formVersionCounter = pgTable(
  'form_version_counter',
  {
    tenantId: tenantIdColumn(),
    definitionId: uuid('definition_id').notNull(),
    projectId: uuid('project_id'),
    nextNumber: integer('next_number').notNull().default(1),
  },
  (table) => [
    unique('form_version_counter_scope_uq')
      .on(table.tenantId, table.definitionId, table.projectId)
      .nullsNotDistinct(),
    foreignKey({
      name: 'form_version_counter_definition_fk',
      columns: [table.tenantId, table.definitionId],
      foreignColumns: [formDefinition.tenantId, formDefinition.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'form_version_counter_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check('form_version_counter_next_positive', sql`${table.nextNumber} >= 1`),
    tenantPolicy(table),
  ],
).enableRLS();
