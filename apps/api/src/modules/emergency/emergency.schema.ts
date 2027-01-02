/**
 * The emergency contact tree of a project (design `docs/design/emergency-contact-tree.md`). All
 * three tables are class WSH: the database enforces tenant and project, the module narrows who
 * writes. A line's number is site-issued or work: no column holds a personal one.
 */
import {
  EMERGENCY_ENTRY_KINDS,
  EMERGENCY_ENTRY_STATUSES,
  EMERGENCY_KINDS,
  EMERGENCY_PHONE_BASES,
  EMERGENCY_PUBLIC_CODES,
  EMERGENCY_SERVICE_KINDS,
  EMERGENCY_VERIFICATIONS,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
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
import { actorForeignKeys } from '../../platform/database/schema/actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { currentProjectId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { participants } from '../../platform/database/schema/participants.js';
import { projects } from '../../platform/database/schema/projects.js';
import { projectPosition } from '../platform/org-chart/org-chart.schema.js';

const stamped = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

const common = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ...actorColumns(),
  createdAt: stamped('created_at').notNull().defaultNow(),
  updatedAt: stamped('updated_at').notNull().defaultNow(),
  rowVersion: integer('row_version').notNull().default(1),
});

interface Scoped {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

const shared = (table: Scoped & Parameters<typeof actorForeignKeys>[0], name: string) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  return [
    foreignKey({
      name: `${name}_project_fk`,
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, name),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scope,
      withCheck: scope,
    }),
  ];
};

/** One row per project: the state of the review, not the contacts. */
export const emergencyPlans = pgTable(
  'emergency_plans',
  {
    ...common(),
    status: text('status').notNull().default('draft'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedBy: uuid('confirmed_by'),
    nextReviewOn: date('next_review_on'),
    changedSinceConfirmation: boolean('changed_since_confirmation').notNull().default(false),
    siteAddressEn: text('site_address_en'),
    siteAddressAr: text('site_address_ar'),
    siteGateNote: text('site_gate_note'),
  },
  (table) => [
    ...shared(table, 'emergency_plans'),
    unique('emergency_plans_project_uq').on(table.tenantId, table.projectId),
    check('emergency_plans_status_valid', sql`${table.status} in ('draft', 'confirmed')`),
    check(
      'emergency_plans_confirmation_whole',
      sql`(${table.status} = 'confirmed') = (${table.confirmedAt} is not null and ${table.confirmedBy} is not null and ${table.nextReviewOn} is not null)`,
    ),
  ],
).enableRLS();

export const emergencyExternalContacts = pgTable(
  'emergency_external_contacts',
  {
    ...common(),
    serviceKind: text('service_kind').notNull(),
    labelEn: text('label_en'),
    labelAr: text('label_ar'),
    publicNumberCode: text('public_number_code'),
    phone: text('phone'),
    addressEn: text('address_en'),
    addressAr: text('address_ar'),
    sourceUrl: text('source_url'),
    sourceCheckedOn: date('source_checked_on'),
    verification: text('verification').notNull().default('unverified'),
    status: text('status').notNull().default('active'),
    retiredReason: text('retired_reason'),
  },
  (table) => [
    ...shared(table, 'emergency_external_contacts'),
    unique('emergency_external_contacts_scope_uq').on(table.tenantId, table.projectId, table.id),
    index('emergency_external_contacts_idx').on(table.tenantId, table.projectId, table.status),
    check(
      'emergency_external_contacts_kind_valid',
      inList(table.serviceKind, EMERGENCY_SERVICE_KINDS),
    ),
    check(
      'emergency_external_contacts_code_valid',
      inList(table.publicNumberCode, EMERGENCY_PUBLIC_CODES),
    ),
    check(
      'emergency_external_contacts_one_number',
      sql`(${table.publicNumberCode} is null) <> (${table.phone} is null)`,
    ),
    check('emergency_external_contacts_phone_format', sql`${table.phone} ~ '^\\+?[0-9]{3,15}$'`),
    check(
      'emergency_external_contacts_verification_valid',
      inList(table.verification, EMERGENCY_VERIFICATIONS),
    ),
    check(
      'emergency_external_contacts_verified_source',
      sql`${table.verification} <> 'verified' or (${table.sourceUrl} is not null and ${table.sourceCheckedOn} is not null)`,
    ),
    check(
      'emergency_external_contacts_status_valid',
      sql`${table.status} in ('active', 'retired')`,
    ),
  ],
).enableRLS();

/** One line of one call list. */
export const emergencyEntries = pgTable(
  'emergency_entries',
  {
    ...common(),
    emergencyKind: text('emergency_kind').notNull(),
    callOrder: integer('call_order').notNull(),
    entryKind: text('entry_kind').notNull(),
    labelEn: text('label_en'),
    labelAr: text('label_ar'),
    positionId: uuid('position_id'),
    participantId: uuid('participant_id'),
    contactName: text('contact_name'),
    externalId: uuid('external_id'),
    phone: text('phone'),
    phoneBasis: text('phone_basis'),
    instructionEn: text('instruction_en'),
    instructionAr: text('instruction_ar'),
    showNameOnKiosk: boolean('show_name_on_kiosk').notNull().default(false),
    status: text('status').notNull().default('active'),
    retiredReason: text('retired_reason'),
  },
  (table) => [
    ...shared(table, 'emergency_entries'),
    foreignKey({
      name: 'emergency_entries_position_fk',
      columns: [table.tenantId, table.projectId, table.positionId],
      foreignColumns: [projectPosition.tenantId, projectPosition.projectId, projectPosition.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'emergency_entries_participant_fk',
      columns: [table.tenantId, table.projectId, table.participantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'emergency_entries_external_fk',
      columns: [table.tenantId, table.projectId, table.externalId],
      foreignColumns: [
        emergencyExternalContacts.tenantId,
        emergencyExternalContacts.projectId,
        emergencyExternalContacts.id,
      ],
    }).onDelete('restrict'),
    uniqueIndex('emergency_entries_order_uq')
      .on(table.tenantId, table.projectId, table.emergencyKind, table.callOrder)
      .where(sql`${table.status} <> 'retired'`),
    check('emergency_entries_kind_valid', inList(table.emergencyKind, EMERGENCY_KINDS)),
    check('emergency_entries_entry_kind_valid', inList(table.entryKind, EMERGENCY_ENTRY_KINDS)),
    check('emergency_entries_status_valid', inList(table.status, EMERGENCY_ENTRY_STATUSES)),
    check('emergency_entries_basis_valid', inList(table.phoneBasis, EMERGENCY_PHONE_BASES)),
    check('emergency_entries_phone_format', sql`${table.phone} ~ '^\\+?[0-9]{3,15}$'`),
    check(
      'emergency_entries_label_present',
      sql`${table.labelEn} is not null or ${table.labelAr} is not null`,
    ),
    check(
      'emergency_entries_fields_fit_kind',
      sql`case ${table.entryKind}
        when 'position' then ${table.positionId} is not null and ${table.phone} is not null and ${table.phoneBasis} is not null and num_nonnulls(${table.participantId}, ${table.contactName}, ${table.externalId}) = 0
        when 'named_contact' then ${table.participantId} is not null and ${table.contactName} is not null and ${table.phone} is not null and ${table.phoneBasis} is not null and num_nonnulls(${table.positionId}, ${table.externalId}) = 0
        else ${table.externalId} is not null and num_nonnulls(${table.positionId}, ${table.participantId}, ${table.contactName}, ${table.phone}, ${table.phoneBasis}) = 0
      end`,
    ),
  ],
).enableRLS();
