/**
 * The organisation chart of a project (design `docs/design/staff-and-company-documents.md`
 * sections 2.8 and 7). A seat (`project_position`) and who holds it (`position_holder`) are class
 * WSH: the database enforces tenant and project, the module narrows who writes. A holder is staff:
 * a person who signs in, or a named contact with work details only. No worker, no document and no
 * personal phone or email has a column here.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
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
import {
  actorColumns,
  inList,
  tenantIdColumn,
  tenantPolicy,
} from '../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { participants } from '../../../platform/database/schema/participants.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { users } from '../../../platform/database/schema/users.js';
import { staffRoles } from '../../staff-documents/staff-documents.schema.js';

export const HOLDER_KINDS = ['user', 'contact'] as const;
export const CONTACT_VISIBILITIES = ['project', 'organisation', 'hidden'] as const;
export const REQUIREMENT_BASES = ['law', 'practice'] as const;

const stamped = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const record = () => ({
  ...actorColumns(),
  createdAt: stamped('created_at').notNull().defaultNow(),
  updatedAt: stamped('updated_at').notNull().defaultNow(),
  rowVersion: integer('row_version').notNull().default(1),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});
const scoped = (table: {
  readonly tenantId: Parameters<typeof sql>[1];
  readonly projectId: Parameters<typeof sql>[1];
}) => sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

/** One seat on the chart. */
export const projectPosition = pgTable(
  'project_position',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    staffRoleId: uuid('staff_role_id').notNull(),
    /** Tells two seats of one role apart. */
    slotLabel: text('slot_label'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    ...record(),
  },
  (table) => [
    unique('project_position_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    index('project_position_participant_idx').on(
      table.tenantId,
      table.projectId,
      table.participantId,
    ),
    foreignKey({
      name: 'project_position_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'project_position_participant_fk',
      columns: [table.tenantId, table.projectId, table.participantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }),
    foreignKey({
      name: 'project_position_role_fk',
      columns: [table.tenantId, table.staffRoleId],
      foreignColumns: [staffRoles.tenantId, staffRoles.id],
    }),
    ...actorForeignKeys(table, 'project_position'),
    check('project_position_slot_length', sql`char_length(${table.slotLabel}) <= 40`),
    check('project_position_title_en_length', sql`char_length(${table.titleEn}) <= 80`),
    check('project_position_title_ar_length', sql`char_length(${table.titleAr}) <= 80`),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scoped(table),
      withCheck: scoped(table),
    }),
  ],
).enableRLS();

/** Who holds a seat. Work contact details only. */
export const positionHolder = pgTable(
  'position_holder',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    positionId: uuid('position_id').notNull(),
    holderKind: text('holder_kind').notNull(),
    userId: uuid('user_id'),
    contactName: text('contact_name'),
    contactWorkPhone: text('contact_work_phone'),
    contactWorkEmail: text('contact_work_email'),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    isPrimary: boolean('is_primary').notNull().default(true),
    contactVisibility: text('contact_visibility').notNull().default('project'),
    ...record(),
  },
  (table) => [
    unique('position_holder_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    // At most one primary holder of a seat at a time: the constraint settles a race.
    uniqueIndex('position_holder_primary_uq')
      .on(table.tenantId, table.positionId)
      .where(sql`${table.isPrimary} and ${table.validTo} is null and ${table.deletedAt} is null`),
    index('position_holder_position_idx').on(table.tenantId, table.projectId, table.positionId),
    foreignKey({
      name: 'position_holder_position_fk',
      columns: [table.tenantId, table.projectId, table.positionId],
      foreignColumns: [projectPosition.tenantId, projectPosition.projectId, projectPosition.id],
    }),
    foreignKey({
      name: 'position_holder_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    ...actorForeignKeys(table, 'position_holder'),
    check('position_holder_kind_valid', inList(table.holderKind, HOLDER_KINDS)),
    check(
      'position_holder_one_person',
      sql`(${table.holderKind} = 'user') = (${table.userId} is not null) and (${table.holderKind} = 'contact') = (${table.contactName} is not null)`,
    ),
    check(
      'position_holder_contact_details',
      sql`${table.holderKind} = 'contact' or (${table.contactWorkPhone} is null and ${table.contactWorkEmail} is null)`,
    ),
    check(
      'position_holder_visibility_valid',
      inList(table.contactVisibility, CONTACT_VISIBILITIES),
    ),
    check('position_holder_dates_ordered', sql`${table.validTo} >= ${table.validFrom}`),
    check('position_holder_name_length', sql`char_length(${table.contactName}) <= 120`),
    check('position_holder_phone_length', sql`char_length(${table.contactWorkPhone}) <= 30`),
    check('position_holder_email_length', sql`char_length(${table.contactWorkEmail}) <= 254`),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scoped(table),
      withCheck: scoped(table),
    }),
  ],
).enableRLS();

/** Which seats a type of company is expected to fill (design section 7.4). Reference data. */
export const positionRequirement = pgTable(
  'position_requirement',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    partyType: text('party_type').notNull(),
    staffRoleId: uuid('staff_role_id').notNull(),
    minCount: integer('min_count').notNull(),
    basis: text('basis').notNull(),
  },
  (table) => [
    unique('position_requirement_party_role_uq').on(
      table.tenantId,
      table.partyType,
      table.staffRoleId,
    ),
    foreignKey({
      name: 'position_requirement_role_fk',
      columns: [table.tenantId, table.staffRoleId],
      foreignColumns: [staffRoles.tenantId, staffRoles.id],
    }),
    check('position_requirement_min_count', sql`${table.minCount} between 1 and 20`),
    check('position_requirement_basis_valid', inList(table.basis, REQUIREMENT_BASES)),
    tenantPolicy(table),
  ],
).enableRLS();
