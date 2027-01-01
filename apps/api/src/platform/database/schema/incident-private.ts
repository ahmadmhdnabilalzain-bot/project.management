/**
 * Who an injured person is and what happened to their body (design `04-hse-incidents.md` §3.4):
 * the most private data of the product. Class PRV (RULINGS §2): a row belongs to the company that holds the person, so no other company
 * reads it at all, and inside that company only a key an access row names. The application's
 * login only reads, and only the rows an access row names one of its keys for; every write goes
 * through the function `hse_record_incident_person`, whose role `pm_hse` holds the other policies.
 * The values are sealed under a key of the case, so one case can be erased by destroying its key.
 */
import { type AnyColumn, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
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
import { tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentPrincipalKeys } from './current-scope.js';
import { definerReads, definerScope, hseDefinerRole } from './hse-definer.js';
import { incidentCases } from './incidents.js';
import { organisations } from './organisations.js';
import { tenantProjectScope } from './permits.js';

const appRole = pgRole('pm_app').existing();

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

/** An access row names one of the caller's keys, is not revoked and has not run out. */
const granted = (
  table: { tenantId: AnyColumn; incidentId: AnyColumn; caseId: AnyColumn },
  scope: 'identity' | 'medical',
) => sql`exists (select 1 from incident_private_access a where a.tenant_id = ${table.tenantId}
  and a.incident_id = ${table.incidentId} and a.case_id = ${table.caseId}
  and a.scope = '${sql.raw(scope)}' and a.revoked_at is null
  and coalesce(a.expires_on, 'infinity'::date) >= current_date
  and a.principal_key = any (${currentPrincipalKeys}))`;

const definerPolicies = (table: { tenantId: AnyColumn; projectId: AnyColumn }) => [
  definerReads(table),
  pgPolicy('hse_definer_insert', {
    for: 'insert',
    to: hseDefinerRole,
    withCheck: definerScope(table),
  }),
];

/** The holding company's rows only: the platform's private class. */
const ownerOnly = (table: { ownerOrgId: AnyColumn }) =>
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'all',
    to: appRole,
    using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
  });

const prvPolicies = (
  table: Parameters<typeof tenantProjectScope>[0] & {
    ownerOrgId: AnyColumn;
    incidentId: AnyColumn;
    caseId: AnyColumn;
  },
  scope: 'identity' | 'medical',
) => [
  tenantProjectScope(table),
  ownerOnly(table),
  pgPolicy('prv_access', {
    as: 'restrictive',
    for: 'select',
    to: appRole,
    using: granted(table, scope),
  }),
  ...definerPolicies(table),
];

const caseColumns = {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  incidentId: uuid('incident_id').notNull(),
  caseId: uuid('case_id').notNull(),
  /** The company that holds the record: the employer, or the main contractor for one without a login. */
  ownerOrgId: uuid('owner_org_id').notNull(),
  recordedBy: uuid('recorded_by').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
};

const caseKeys = (
  name: string,
  table: {
    tenantId: never;
    projectId: never;
    caseId: never;
    ownerOrgId: never;
  },
) => [
  foreignKey({
    name: `${name}_case_fk`,
    columns: [table.tenantId, table.projectId, table.caseId],
    foreignColumns: [incidentCases.tenantId, incidentCases.projectId, incidentCases.id],
  }).onDelete('restrict'),
  foreignKey({
    name: `${name}_owner_fk`,
    columns: [table.tenantId, table.ownerOrgId],
    foreignColumns: [organisations.tenantId, organisations.id],
  }).onDelete('restrict'),
];

export const incidentPersons = pgTable(
  'incident_persons',
  {
    ...caseColumns,
    fullName: bytea('full_name_enc').notNull(),
    nationality: bytea('nationality_enc'),
    contact: bytea('contact_enc'),
    identityDocumentRef: bytea('identity_document_ref_enc'),
  },
  (table) => [
    unique('incident_persons_case_uq').on(table.tenantId, table.caseId),
    ...caseKeys('incident_persons', table as never),
    ...prvPolicies(table, 'identity'),
  ],
);

export const incidentMedical = pgTable(
  'incident_medical',
  {
    ...caseColumns,
    injuryNature: bytea('injury_nature_enc').notNull(),
    bodyPart: bytea('body_part_enc'),
    treatmentLevel: bytea('treatment_level_enc').notNull(),
    treatmentNotes: bytea('treatment_notes_enc'),
    lostDaysBasis: bytea('lost_days_basis_enc'),
    fitToReturnOn: bytea('fit_to_return_on_enc'),
    /** Health data: never exported, never offline, never indexed, never given to AI. */
    healthFlag: boolean('health_flag').notNull().default(true),
  },
  (table) => [
    unique('incident_medical_case_uq').on(table.tenantId, table.caseId),
    check('incident_medical_is_health_data', sql`${table.healthFlag}`),
    ...caseKeys('incident_medical', table as never),
    ...prvPolicies(table, 'medical'),
  ],
);

/** The only thing the PRV policies read. Its own policy names no table, so nothing can recurse. */
export const incidentPrivateAccess = pgTable(
  'incident_private_access',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    incidentId: uuid('incident_id').notNull(),
    caseId: uuid('case_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    scope: text('scope').notNull(),
    principalKey: text('principal_key').notNull(),
    basis: text('basis').notNull(),
    grantedBy: uuid('granted_by').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
    expiresOn: date('expires_on'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('incident_private_access_live_uq')
      .on(table.tenantId, table.caseId, table.scope, table.principalKey)
      .where(sql`${table.revokedAt} is null`),
    index('incident_private_access_case_idx').on(table.tenantId, table.projectId, table.caseId),
    foreignKey({
      name: 'incident_private_access_case_fk',
      columns: [table.tenantId, table.projectId, table.caseId],
      foreignColumns: [incidentCases.tenantId, incidentCases.projectId, incidentCases.id],
    }).onDelete('restrict'),
    check('incident_private_access_scope', sql`${table.scope} in ('identity', 'medical')`),
    check('incident_private_access_basis', sql`${table.basis} in ('employer', 'grant')`),
    check('incident_private_access_key', sql`${table.principalKey} ~ '^(participant|user|role):'`),
    tenantProjectScope(table),
    ownerOnly(table),
    pgPolicy('own_keys', {
      as: 'restrictive',
      for: 'select',
      to: appRole,
      using: sql`${table.principalKey} = any (${currentPrincipalKeys})`,
    }),
    ...definerPolicies(table),
  ],
);
