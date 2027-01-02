/**
 * The index of specification sections of a project (design 02 §2.5.1b), class WSH: the whole
 * project reads it. Rows are retired, never deleted, so an old submittal keeps its section.
 */
import { SPEC_SECTION_SOURCES, SPEC_SECTION_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../platform/database/schema/actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { grtWritePolicies } from '../../../platform/grants/grt-table.js';
import { INDEX_MAINTAINER_TYPES } from './index-maintainers.js';
import { sectionKeySql } from './section-key.js';

const keeper = { as: 'restrictive', to: 'pm_app' } as const;

/** The bound organisation takes part in the bound project as one who keeps the index. */
const keptByCaller = sql`exists (select 1 from participants p where p.tenant_id = ${currentTenantId} and p.project_id = ${currentProjectId} and p.organisation_id = ${currentPartyOrgId} and p.party_type in (${sql.raw(INDEX_MAINTAINER_TYPES.map((type) => `'${type}'`).join(', '))}) and p.status <> 'removed' and p.deleted_at is null)`;

export const specSections = pgTable(
  'spec_sections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** The company that loaded the row. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    sectionNo: text('section_no').notNull(),
    titleEn: text('title_en').notNull(),
    titleAr: text('title_ar'),
    division: text('division'),
    status: text('status', { enum: SPEC_SECTION_STATUSES }).notNull().default('active'),
    source: text('source', { enum: SPEC_SECTION_SOURCES }).notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      unique('spec_sections_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
      uniqueIndex('spec_sections_number_uq').on(
        table.tenantId,
        table.projectId,
        sectionKeySql(table.sectionNo),
      ),
      foreignKey({
        name: 'spec_sections_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'spec_sections_owner_org_fk',
        columns: [table.tenantId, table.ownerOrgId],
        foreignColumns: [organisations.tenantId, organisations.id],
      }),
      ...actorForeignKeys(table, 'spec_sections'),
      check('spec_sections_number_length', sql`length(${table.sectionNo}) between 1 and 32`),
      check('spec_sections_number_written', sql`${sectionKeySql(table.sectionNo)} <> ''`),
      check('spec_sections_title_present', sql`btrim(${table.titleEn}) <> ''`),
      check('spec_sections_status_valid', inList(table.status, SPEC_SECTION_STATUSES)),
      check('spec_sections_source_valid', inList(table.source, SPEC_SECTION_SOURCES)),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      // Only an active party writes (migration 0025).
      ...grtWritePolicies(),
      // Nor may anyone who takes part write it: the index has its keepers.
      pgPolicy('index_keeper_insert', { ...keeper, for: 'insert', withCheck: keptByCaller }),
      pgPolicy('index_keeper_update', {
        ...keeper,
        for: 'update',
        using: sql`true`,
        withCheck: keptByCaller,
      }),
    ];
  },
).enableRLS();
