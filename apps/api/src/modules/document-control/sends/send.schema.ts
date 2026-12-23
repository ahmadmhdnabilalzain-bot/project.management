import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  customType,
  foreignKey,
  integer,
  pgPolicy,
  pgRole,
  type PgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { users } from '../../../platform/database/schema/users.js';
import { leasedJobColumns } from '../../../platform/events/consumers/leased-job-store.js';

/**
 * What the main contractor sends to its subcontractors by email
 * (docs/design/send-to-subcontractor.md). All three tables are class PRV: only the company that
 * sends reads them, so no other party sees an address or that anything was sent.
 */

const pmApp = pgRole('pm_app').existing();

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

type Scoped = Record<'tenantId' | 'projectId' | 'ownerOrgId', AnyPgColumn>;

function ownerPolicies(table: Scoped): PgPolicy[] {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const owner = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
  return [
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: pmApp,
      using: scope,
      withCheck: scope,
    }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: pmApp,
      using: owner,
      withCheck: owner,
    }),
  ];
}

const scopeColumns = () => ({
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
  /** The company that sends: the main contractor. */
  ownerOrgId: uuid('owner_org_id').notNull(),
});

export const CONTACT_STATES = ['unconfirmed', 'confirmed', 'retired'] as const;
export type ContactState = (typeof CONTACT_STATES)[number];

/** A person at a subcontractor who may be written to. Never edited: retired and added anew. */
export const subcontractorContacts = pgTable(
  'subcontractor_contacts',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    subcontractorOrgId: uuid('subcontractor_org_id').notNull(),
    /** Name and hash are erased thirty days after the contact is retired. */
    name: text('name'),
    /** The address, sealed; taken away when the contact is retired. */
    emailSealed: bytea('email_sealed'),
    sealingKeyId: text('sealing_key_id'),
    /** Keyed hash of the address: says whether it is already there without reading it. */
    emailHash: text('email_hash'),
    state: text('state').$type<ContactState>().notNull().default('unconfirmed'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    confirmedBy: uuid('confirmed_by'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    retiredBy: uuid('retired_by'),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    foreignKey({
      name: 'subcontractor_contacts_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'subcontractor_contacts_company_fk',
      columns: [table.tenantId, table.subcontractorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'subcontractor_contacts_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'subcontractor_contacts_confirmed_by_fk',
      columns: [table.tenantId, table.confirmedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    unique('subcontractor_contacts_scope_uq').on(table.tenantId, table.id),
    uniqueIndex('subcontractor_contacts_live_address_uq')
      .on(table.tenantId, table.projectId, table.ownerOrgId, table.emailHash)
      .where(sql`${table.state} <> 'retired'`),
    check(
      'subcontractor_contacts_state_valid',
      sql`${table.state} in ('unconfirmed', 'confirmed', 'retired')`,
    ),
    check('subcontractor_contacts_name_length', sql`char_length(${table.name}) between 1 and 120`),
    check('subcontractor_contacts_hash_format', sql`${table.emailHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'subcontractor_contacts_address_kept_while_live',
      sql`(${table.state} = 'retired') = (${table.emailSealed} is null) and (${table.emailSealed} is null) = (${table.sealingKeyId} is null)`,
    ),
    check(
      'subcontractor_contacts_erased_only_when_retired',
      sql`${table.state} = 'retired' or (${table.name} is not null and ${table.emailHash} is not null)`,
    ),
    check(
      'subcontractor_contacts_second_person',
      sql`${table.confirmedBy} is distinct from ${table.createdBy} and (${table.confirmedBy} is null) = (${table.confirmedAt} is null) and (${table.state} <> 'confirmed' or ${table.confirmedBy} is not null) and (${table.state} <> 'unconfirmed' or ${table.confirmedBy} is null)`,
    ),
    ...ownerPolicies(table),
  ],
).enableRLS();

/** One send: the message, and the worker's job to hand it to the mail server. */
export const submittalSends = pgTable(
  'submittal_sends',
  {
    ...leasedJobColumns(),
    ...scopeColumns(),
    submittalId: uuid('submittal_id').notNull(),
    revisionId: uuid('revision_id').notNull(),
    contactId: uuid('contact_id').notNull(),
    /** The line the sender wrote; never money. */
    note: text('note'),
    sentBy: uuid('sent_by').notNull(),
    /** Set just before the message is offered to the mail server: from then its fate may be unknown. */
    handedAt: timestamp('handed_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'submittal_sends_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'submittal_sends_contact_fk',
      columns: [table.tenantId, table.contactId],
      foreignColumns: [subcontractorContacts.tenantId, subcontractorContacts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'submittal_sends_sent_by_fk',
      columns: [table.tenantId, table.sentBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    unique('submittal_sends_scope_uq').on(table.tenantId, table.id),
    check(
      'submittal_sends_status_valid',
      sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
    ),
    check('submittal_sends_note_length', sql`char_length(${table.note}) between 1 and 500`),
    check(
      'submittal_sends_failure_code_format',
      sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
    ),
    ...ownerPolicies(table),
  ],
).enableRLS();

export const SENT_FILE_KINDS = ['stamped', 'sheet'] as const;
export type SentFileKind = (typeof SENT_FILE_KINDS)[number];

/** What one send attached, as it was: written once. */
export const submittalSendFiles = pgTable(
  'submittal_send_files',
  {
    sendId: uuid('send_id').notNull(),
    ...scopeColumns(),
    attachmentId: uuid('attachment_id').notNull(),
    kind: text('kind').$type<SentFileKind>().notNull(),
    filename: text('filename').notNull(),
    sha256: text('sha256').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'submittal_send_files_pk',
      columns: [table.tenantId, table.sendId, table.attachmentId],
    }),
    foreignKey({
      name: 'submittal_send_files_send_fk',
      columns: [table.tenantId, table.sendId],
      foreignColumns: [submittalSends.tenantId, submittalSends.id],
    }).onDelete('restrict'),
    check('submittal_send_files_kind_valid', sql`${table.kind} in ('stamped', 'sheet')`),
    check('submittal_send_files_sha256_format', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    ...ownerPolicies(table),
  ],
).enableRLS();
