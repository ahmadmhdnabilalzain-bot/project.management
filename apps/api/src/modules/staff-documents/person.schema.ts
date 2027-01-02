import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { workers } from '../roster/index.js';
import { actorColumns, inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { users } from '../../platform/database/schema/users.js';
import { documentTypes, staffRoles } from './staff-documents.schema.js';
import {
  DOCUMENT_STATES,
  PERSON_EMIRATE_PROFILES,
  PERSON_STATUSES,
  PERSON_SUBJECT_KINDS,
  RESIDENCY_REGIMES,
} from '@pm/contracts';

/**
 * A person's compliance record and documents (design `docs/design/staff-and-company-documents.md`
 * sections 2.4 and 3.5; `named-people-privacy.md`). Both are class PRV with no project line: only
 * the organisation that holds the record reads them. That is the employer, or the main contractor
 * for a record-only employer (RULINGS §14). Neither table holds a name.
 */

const pmApp = pgRole('pm_app').existing();

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
});

const holderPolicies = (table: { readonly tenantId: unknown; readonly ownerOrgId: unknown }) => [
  pgPolicy('tenant_isolation', {
    for: 'all',
    to: pmApp,
    using: sql`${table.tenantId} = ${currentTenantId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId}`,
  }),
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
  }),
];

const envelope = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ...actorColumns(),
  rowVersion: integer('row_version').notNull().default(1),
});

export const personRecords = pgTable(
  'person_record',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    /** The organisation that holds the record. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
    subjectKind: text('subject_kind').notNull(),
    userId: uuid('user_id'),
    workerId: uuid('worker_id'),
    /**
     * The person's job; it drives the required documents. Null, like the two below, on a record the
     * database made with a worker and nobody has completed: such a person is not assessed.
     */
    staffRoleId: uuid('staff_role_id'),
    emirateProfile: text('emirate_profile'),
    residencyRegime: text('residency_regime'),
    status: text('status').notNull().default('active'),
    offboardedAt: timestamp('offboarded_at', { withTimezone: true }),
    /** The last day of service: the retention clock starts here. */
    endOfServiceAt: date('end_of_service_at'),
    isSynthetic: boolean('is_synthetic').notNull().default(false),
    ...envelope(),
  },
  (table) => [
    // A document proves through this key that it has the holder of its person.
    unique('person_record_holder_key').on(table.tenantId, table.ownerOrgId, table.id),
    // A pay line proves through this key that it pays the holder's own worker.
    unique('person_record_worker_key').on(
      table.tenantId,
      table.ownerOrgId,
      table.employerOrgId,
      table.workerId,
      table.id,
    ),
    uniqueIndex('person_record_user_unique')
      .on(table.tenantId, table.ownerOrgId, table.userId)
      .where(sql`${table.userId} is not null and ${table.status} <> 'offboarded'`),
    uniqueIndex('person_record_worker_unique')
      .on(table.tenantId, table.ownerOrgId, table.workerId)
      .where(sql`${table.workerId} is not null and ${table.status} <> 'offboarded'`),
    foreignKey({
      name: 'person_record_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'person_record_employer_fk',
      columns: [table.tenantId, table.employerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'person_record_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    // Holder and employer are the worker's own, which the roster's triggers have checked.
    foreignKey({
      name: 'person_record_worker_fk',
      columns: [table.tenantId, table.ownerOrgId, table.employerOrgId, table.workerId],
      foreignColumns: [workers.tenantId, workers.ownerOrgId, workers.employerOrgId, workers.id],
    }),
    foreignKey({
      name: 'person_record_role_fk',
      columns: [table.tenantId, table.staffRoleId],
      foreignColumns: [staffRoles.tenantId, staffRoles.id],
    }),
    check('person_record_kind_valid', inList(table.subjectKind, PERSON_SUBJECT_KINDS)),
    check(
      'person_record_one_subject',
      sql`(${table.subjectKind} = 'user') = (${table.userId} is not null) and (${table.subjectKind} = 'worker') = (${table.workerId} is not null)`,
    ),
    check('person_record_emirate_valid', inList(table.emirateProfile, PERSON_EMIRATE_PROFILES)),
    check('person_record_regime_valid', inList(table.residencyRegime, RESIDENCY_REGIMES)),
    check('person_record_status_valid', inList(table.status, PERSON_STATUSES)),
    check(
      'person_record_offboarded_has_dates',
      sql`(${table.status} = 'offboarded') = (${table.offboardedAt} is not null) and (${table.status} = 'offboarded') = (${table.endOfServiceAt} is not null)`,
    ),
    check('person_record_row_version_positive', sql`${table.rowVersion} >= 1`),
    ...holderPolicies(table),
  ],
).enableRLS();

export const personDocuments = pgTable(
  'person_document',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    personId: uuid('person_id').notNull(),
    documentTypeId: uuid('document_type_id').notNull(),
    state: text('state').notNull().default('draft'),
    supersedesId: uuid('supersedes_id'),
    /** Sealed under the person's data key (`person-document-number.ts`). S3. */
    numberEnc: bytea('number_enc'),
    /** What a default read shows: four dots and at most the last four characters. */
    numberMask: text('number_mask'),
    issueDate: date('issue_date'),
    expiryDate: date('expiry_date'),
    issuingBody: text('issuing_body'),
    /** Copied from the type by the database, and never changed. */
    health: boolean('health').notNull().default(false),
    submittedBy: uuid('submitted_by_user_id'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    ...envelope(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    unique('person_document_renewal_key').on(
      table.tenantId,
      table.ownerOrgId,
      table.personId,
      table.documentTypeId,
      table.id,
    ),
    uniqueIndex('person_document_one_renewal')
      .on(table.tenantId, table.ownerOrgId, table.supersedesId)
      .where(sql`${table.supersedesId} is not null and ${table.deletedAt} is null`),
    index('person_document_person_idx').on(
      table.tenantId,
      table.ownerOrgId,
      table.personId,
      table.id,
    ),
    foreignKey({
      name: 'person_document_person_fk',
      columns: [table.tenantId, table.ownerOrgId, table.personId],
      foreignColumns: [personRecords.tenantId, personRecords.ownerOrgId, personRecords.id],
    }),
    foreignKey({
      name: 'person_document_type_fk',
      columns: [table.tenantId, table.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
    }),
    foreignKey({
      name: 'person_document_supersedes_fk',
      columns: [
        table.tenantId,
        table.ownerOrgId,
        table.personId,
        table.documentTypeId,
        table.supersedesId,
      ],
      foreignColumns: [
        table.tenantId,
        table.ownerOrgId,
        table.personId,
        table.documentTypeId,
        table.id,
      ],
    }),
    check('person_document_state_valid', inList(table.state, DOCUMENT_STATES)),
    // Byte 0 is the envelope version, so a number written as text is refused.
    check(
      'person_document_number_sealed',
      sql`${table.numberEnc} is null or (octet_length(${table.numberEnc}) >= 30 and get_byte(${table.numberEnc}, 0) = 1)`,
    ),
    check(
      'person_document_mask_shape',
      sql`${table.numberMask} is null or ${table.numberMask} ~ '^••••.{0,4}$'`,
    ),
    check(
      'person_document_number_has_mask',
      sql`(${table.numberEnc} is null) = (${table.numberMask} is null)`,
    ),
    check(
      'person_document_dates_ordered',
      sql`${table.expiryDate} is null or ${table.issueDate} is null or ${table.expiryDate} >= ${table.issueDate}`,
    ),
    check(
      'person_document_submitted_has_submitter',
      sql`${table.state} = 'draft' or (${table.submittedBy} is not null and ${table.submittedAt} is not null)`,
    ),
    check(
      'person_document_only_drafts_removed',
      sql`${table.deletedAt} is null or ${table.state} = 'draft'`,
    ),
    check(
      'person_document_issuing_body_length',
      sql`${table.issuingBody} is null or char_length(${table.issuingBody}) between 1 and 120`,
    ),
    check('person_document_row_version_positive', sql`${table.rowVersion} >= 1`),
    ...holderPolicies(table),
  ],
).enableRLS();
