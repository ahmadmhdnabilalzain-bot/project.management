/**
 * Requirements of a system (docs/design/specified-against-submitted.md section 2.1).
 * The draft is PRV, private to the consultant that writes it. What is issued is WSH, read by the
 * project, written by the consultant that issues it and never changed afterwards.
 */
import { CERTIFICATE_KINDS, type RequirementBody, REQUIREMENT_BASES } from '@pm/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
  type PgPolicy,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { users } from '../../../platform/database/schema/users.js';
import { grtWritePolicies } from '../../../platform/grants/grt-table.js';
import { specSections } from '../spec-sections/spec-section.schema.js';

export const CLAUSE_KINDS = [
  'at_least',
  'at_most',
  'equal',
  'between',
  'one_of',
  'yes_no',
  'standard',
  'judged',
] as const;

/** Who writes requirements (design 6.1). The policy catalogue says the same. */
export const REQUIREMENT_AUTHOR_TYPES = [
  'lead_consultant',
  'mep_consultant',
  'design_subconsultant',
  'supervision_consultant',
] as const;

const restrictive = { as: 'restrictive', to: 'pm_app' } as const;

export const writesForAConsultant = sql`exists (select 1 from participants p where p.tenant_id = ${currentTenantId} and p.project_id = ${currentProjectId} and p.organisation_id = ${currentPartyOrgId} and p.party_type in (${sql.raw(REQUIREMENT_AUTHOR_TYPES.map((type) => `'${type}'`).join(', '))}) and p.status <> 'removed' and p.deleted_at is null)`;

type Scoped = Record<'tenantId' | 'projectId', AnyPgColumn>;

const scopeOf = (table: Scoped): SQL =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

const projectScope = (table: Scoped): PgPolicy =>
  pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: scopeOf(table),
    withCheck: scopeOf(table),
  });

const issuerOnly = (owner: AnyPgColumn): PgPolicy =>
  pgPolicy('requirement_issuer_insert', {
    ...restrictive,
    for: 'insert',
    withCheck: sql`${owner} = ${currentPartyOrgId} and ${writesForAConsultant}`,
  });

const columns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  /** The consultant that writes the row. */
  ownerOrgId: uuid('owner_org_id').notNull(),
});

type Owned = Scoped & Record<'ownerOrgId', AnyPgColumn>;

const writtenBy = (tenantId: AnyPgColumn, actor: AnyPgColumn, name: string) =>
  foreignKey({
    name,
    columns: [tenantId, actor],
    foreignColumns: [users.tenantId, users.id],
  }).onDelete('restrict');

const ownedKeys = (table: Owned, name: string) => [
  foreignKey({
    name: `${name}_project_fk`,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [projects.tenantId, projects.id],
  }).onDelete('restrict'),
  foreignKey({
    name: `${name}_owner_org_fk`,
    columns: [table.tenantId, table.ownerOrgId],
    foreignColumns: [organisations.tenantId, organisations.id],
  }).onDelete('restrict'),
];

const header = () => ({
  nameEn: text('name_en').notNull(),
  nameAr: text('name_ar').notNull(),
  disciplineCode: text('discipline_code').notNull(),
  specSectionId: uuid('spec_section_id').notNull(),
});

const sectionKeyOf = (table: Scoped & Record<'specSectionId', AnyPgColumn>, name: string) =>
  foreignKey({
    name: `${name}_section_fk`,
    columns: [table.tenantId, table.projectId, table.specSectionId],
    foreignColumns: [specSections.tenantId, specSections.projectId, specSections.id],
  }).onDelete('restrict');

export const requirementDrafts = pgTable(
  'requirement_drafts',
  {
    ...columns(),
    systemCode: text('system_code').notNull(),
    ...header(),
    body: jsonb('body').$type<RequirementBody>().notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').notNull(),
  },
  (table) => {
    const own = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
    return [
      // One open draft per system and company: another company's draft is not even a conflict.
      unique('requirement_drafts_code_uq').on(
        table.tenantId,
        table.projectId,
        table.ownerOrgId,
        table.systemCode,
      ),
      ...ownedKeys(table, 'requirement_drafts'),
      writtenBy(table.tenantId, table.updatedBy, 'requirement_drafts_updated_by_fk'),
      sectionKeyOf(table, 'requirement_drafts'),
      projectScope(table),
      pgPolicy('prv_owner_org', { ...restrictive, for: 'all', using: own, withCheck: own }),
      ...grtWritePolicies(),
    ];
  },
).enableRLS();

export const requirementSystems = pgTable(
  'requirement_systems',
  {
    ...columns(),
    systemCode: text('system_code').notNull(),
    ...header(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    unique('requirement_systems_code_uq').on(table.tenantId, table.projectId, table.systemCode),
    // What an offer names: a system of this project.
    unique('requirement_systems_place_uq').on(table.tenantId, table.projectId, table.id),
    // Revisions point at the owner too, so no other company can add one.
    unique('requirement_systems_scope_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    writtenBy(table.tenantId, table.createdBy, 'requirement_systems_created_by_fk'),
    ...ownedKeys(table, 'requirement_systems'),
    sectionKeyOf(table, 'requirement_systems'),
    projectScope(table),
    issuerOnly(table.ownerOrgId),
    ...grtWritePolicies(),
  ],
).enableRLS();

export const requirementRevisions = pgTable(
  'requirement_revisions',
  {
    ...columns(),
    systemId: uuid('system_id').notNull(),
    revisionNo: integer('revision_no').notNull(),
    /** The header as it was issued; the system row keeps the first. */
    ...header(),
    orEqual: boolean('or_equal').notNull(),
    basis: text('basis', { enum: REQUIREMENT_BASES }).notNull(),
    basisRecordId: uuid('basis_record_id'),
    reason: text('reason'),
    issuedBy: uuid('issued_by').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    contentSha256: text('content_sha256').notNull(),
    /** The version the draft had when it was issued; the next draft starts above it. */
    draftVersion: integer('draft_version').notNull(),
  },
  (table) => [
    unique('requirement_revisions_no_uq').on(table.tenantId, table.systemId, table.revisionNo),
    // What an offer pins: a revision of its own system.
    unique('requirement_revisions_place_uq').on(
      table.tenantId,
      table.projectId,
      table.systemId,
      table.id,
    ),
    unique('requirement_revisions_scope_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    foreignKey({
      name: 'requirement_revisions_system_fk',
      columns: [table.tenantId, table.projectId, table.systemId, table.ownerOrgId],
      foreignColumns: [
        requirementSystems.tenantId,
        requirementSystems.projectId,
        requirementSystems.id,
        requirementSystems.ownerOrgId,
      ],
    }).onDelete('restrict'),
    writtenBy(table.tenantId, table.issuedBy, 'requirement_revisions_issued_by_fk'),
    ...ownedKeys(table, 'requirement_revisions'),
    sectionKeyOf(table, 'requirement_revisions'),
    check('requirement_revisions_basis_valid', inList(table.basis, REQUIREMENT_BASES)),
    check(
      'requirement_revisions_change_explained',
      sql`(${table.revisionNo} = 1) = (${table.basis} = 'initial') and (${table.basis} <> 'correction' or ${table.reason} is not null)`,
    ),
    projectScope(table),
    issuerOnly(table.ownerOrgId),
    ...grtWritePolicies(),
  ],
).enableRLS();

/** A child of one revision: its place in the list, and the key of the revision. */
const child = () => ({
  ...columns(),
  revisionId: uuid('revision_id').notNull(),
  position: integer('position').notNull(),
});

type Child = Owned & Record<'revisionId' | 'position', AnyPgColumn>;

const childRules = (table: Child, name: string) => [
  unique(`${name}_position_uq`).on(table.tenantId, table.revisionId, table.position),
  foreignKey({
    name: `${name}_revision_fk`,
    columns: [table.tenantId, table.projectId, table.revisionId, table.ownerOrgId],
    foreignColumns: [
      requirementRevisions.tenantId,
      requirementRevisions.projectId,
      requirementRevisions.id,
      requirementRevisions.ownerOrgId,
    ],
  }).onDelete('restrict'),
  ...ownedKeys(table, name),
  projectScope(table),
  issuerOnly(table.ownerOrgId),
  ...grtWritePolicies(),
];

export const requirementClauses = pgTable(
  'requirement_clauses',
  {
    ...child(),
    clause: text('clause').notNull(),
    textEn: text('text_en').notNull(),
    textAr: text('text_ar').notNull(),
    mandatory: boolean('mandatory').notNull(),
    kind: text('kind', { enum: CLAUSE_KINDS }).notNull(),
    value: numeric('value', { mode: 'number' }),
    min: numeric('min', { mode: 'number' }),
    max: numeric('max', { mode: 'number' }),
    unit: text('unit'),
    options: text('options').array(),
    standards: text('standards').array(),
    match: text('match', { enum: ['all', 'any'] }),
    /** For `yes_no`: which answer complies. */
    expected: boolean('expected'),
  },
  (table) => {
    // Exactly the columns of its kind, and no other.
    const filled = sql`(case when ${table.value} is not null then 'v' else '' end) || (case when ${table.min} is not null then 'n' else '' end) || (case when ${table.max} is not null then 'x' else '' end) || (case when ${table.unit} is not null then 'u' else '' end) || (case when ${table.options} is not null then 'o' else '' end) || (case when ${table.standards} is not null then 's' else '' end) || (case when ${table.match} is not null then 'm' else '' end) || (case when ${table.expected} is not null then 'e' else '' end)`;
    return [
      unique('requirement_clauses_number_uq').on(table.tenantId, table.revisionId, table.clause),
      check('requirement_clauses_kind_valid', inList(table.kind, CLAUSE_KINDS)),
      check(
        'requirement_clauses_kind_whole',
        sql`${filled} = case ${table.kind} when 'between' then 'nxu' when 'one_of' then 'o' when 'yes_no' then 'e' when 'standard' then 'sm' when 'judged' then '' else 'vu' end`,
      ),
      check('requirement_clauses_range_ordered', sql`${table.min} <= ${table.max}`),
      ...childRules(table, 'requirement_clauses'),
    ];
  },
).enableRLS();

export const requirementMakers = pgTable(
  'requirement_makers',
  {
    ...child(),
    makerName: text('maker_name').notNull(),
    makerKey: text('maker_key').notNull(),
    origin: text('origin'),
    note: text('note'),
  },
  (table) => [
    unique('requirement_makers_key_uq').on(table.tenantId, table.revisionId, table.makerKey),
    ...childRules(table, 'requirement_makers'),
  ],
).enableRLS();

export const requirementCertificates = pgTable(
  'requirement_certificates',
  {
    ...child(),
    kind: text('kind', { enum: CERTIFICATE_KINDS }).notNull(),
    labelEn: text('label_en').notNull(),
    labelAr: text('label_ar').notNull(),
  },
  (table) => [
    check('requirement_certificates_kind_valid', inList(table.kind, CERTIFICATE_KINDS)),
    ...childRules(table, 'requirement_certificates'),
  ],
).enableRLS();
