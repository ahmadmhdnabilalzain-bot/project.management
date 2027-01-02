/**
 * The offer of a submittal revision and what the consultant's decision recorded of it
 * (docs/design/specified-against-submitted.md section 2.1). The offer is GRT with its revision:
 * written on a draft only (trigger), read by whoever holds the revision. An accepted equal is WSH,
 * written by a consultant and never changed.
 */
import { CERTIFICATE_KINDS, type ClauseReason, type ComparisonResult } from '@pm/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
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
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../../platform/database/schema/current-tenant.js';
import { users } from '../../../../platform/database/schema/users.js';
import {
  grtChildPolicies,
  grtCopyReadsOnlyPolicies,
  grtWritePolicies,
} from '../../../../platform/grants/grt-table.js';
import {
  requirementRevisions,
  requirementSystems,
  writesForAConsultant,
} from '../../requirements/requirement.schema.js';
import { SUBMITTAL_REVISION_RECORD_TYPE, submittalRevisions } from '../submittal.schema.js';

const columns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
});

type Scoped = Record<'tenantId' | 'projectId', AnyPgColumn>;
type OfRevision = Scoped & Record<'submittalRevisionId', AnyPgColumn>;

const ofRevision = () => ({
  ...columns(),
  submittalRevisionId: uuid('submittal_revision_id').notNull(),
});

const revisionKey = (table: OfRevision, name: string) =>
  foreignKey({
    name: `${name}_revision_fk`,
    columns: [table.tenantId, table.projectId, table.submittalRevisionId],
    foreignColumns: [
      submittalRevisions.tenantId,
      submittalRevisions.projectId,
      submittalRevisions.id,
    ],
  }).onDelete('restrict');

const grantedWithItsRevision = (table: OfRevision & { readonly id: AnyPgColumn }) => [
  ...grtChildPolicies(
    { ...table, parentId: table.submittalRevisionId },
    SUBMITTAL_REVISION_RECORD_TYPE,
  ),
  ...grtCopyReadsOnlyPolicies(table, {
    type: SUBMITTAL_REVISION_RECORD_TYPE,
    id: table.submittalRevisionId,
  }),
];

const systemKey = (table: Scoped & Record<'systemId', AnyPgColumn>, name: string) =>
  foreignKey({
    name: `${name}_system_fk`,
    columns: [table.tenantId, table.projectId, table.systemId],
    foreignColumns: [
      requirementSystems.tenantId,
      requirementSystems.projectId,
      requirementSystems.id,
    ],
  }).onDelete('restrict');

export const submittalOffers = pgTable(
  'submittal_offers',
  {
    ...ofRevision(),
    systemId: uuid('system_id').notNull(),
    /** Null on a draft; the submit pins the revision then in force. */
    requirementRevisionId: uuid('requirement_revision_id'),
    maker: text('maker'),
    model: text('model'),
    origin: text('origin'),
    supplierName: text('supplier_name'),
  },
  (table) => [
    unique('submittal_offers_revision_uq').on(table.tenantId, table.submittalRevisionId),
    revisionKey(table, 'submittal_offers'),
    systemKey(table, 'submittal_offers'),
    foreignKey({
      name: 'submittal_offers_requirement_fk',
      columns: [table.tenantId, table.projectId, table.systemId, table.requirementRevisionId],
      foreignColumns: [
        requirementRevisions.tenantId,
        requirementRevisions.projectId,
        requirementRevisions.systemId,
        requirementRevisions.id,
      ],
    }).onDelete('restrict'),
    ...grantedWithItsRevision(table),
  ],
).enableRLS();

export const submittalOfferValues = pgTable(
  'submittal_offer_values',
  {
    ...ofRevision(),
    position: integer('position').notNull(),
    clause: text('clause').notNull(),
    number: numeric('number', { mode: 'number' }),
    unit: text('unit'),
    text: text('stated'),
    yes: boolean('yes'),
    standards: text('standards').array(),
    page: integer('page'),
    claimsEquivalence: boolean('claims_equivalence').notNull().default(false),
  },
  (table) => [
    unique('submittal_offer_values_clause_uq').on(
      table.tenantId,
      table.submittalRevisionId,
      table.clause,
    ),
    revisionKey(table, 'submittal_offer_values'),
    ...grantedWithItsRevision(table),
  ],
).enableRLS();

export const submittalOfferCertificates = pgTable(
  'submittal_offer_certificates',
  {
    ...ofRevision(),
    position: integer('position').notNull(),
    kind: text('kind', { enum: CERTIFICATE_KINDS }).notNull(),
    number: text('number').notNull(),
    expiresOn: date('expires_on'),
  },
  (table) => [
    unique('submittal_offer_certificates_position_uq').on(
      table.tenantId,
      table.submittalRevisionId,
      table.position,
    ),
    revisionKey(table, 'submittal_offer_certificates'),
    check('submittal_offer_certificates_kind_valid', inList(table.kind, CERTIFICATE_KINDS)),
    ...grantedWithItsRevision(table),
  ],
).enableRLS();

/** Written in the decision's transaction, once for each step that decided on an offer. */
export const submittalComparisonSnapshots = pgTable(
  'submittal_comparison_snapshots',
  {
    ...ofRevision(),
    stepId: uuid('step_id').notNull(),
    comparison: jsonb('comparison').$type<ComparisonResult>().notNull(),
    /** Free text of the reviewer, held to the money guard by the contract. */
    reasons: jsonb('reasons').$type<ClauseReason[]>().notNull(),
    acceptedEqual: boolean('accepted_equal').notNull(),
    /** Which rules of comparison gave the result. */
    rulesVersion: integer('rules_version').notNull(),
    decidedBy: uuid('decided_by').notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('submittal_comparison_snapshots_step_uq').on(table.tenantId, table.stepId),
    revisionKey(table, 'submittal_comparison_snapshots'),
    foreignKey({
      name: 'submittal_comparison_snapshots_decided_by_fk',
      columns: [table.tenantId, table.decidedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    ...grantedWithItsRevision(table),
  ],
).enableRLS();

const scopeOf = (table: Scoped): SQL =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

export const acceptedEquals = pgTable(
  'accepted_equals',
  {
    ...columns(),
    /** The consultant that accepted it. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    systemId: uuid('system_id').notNull(),
    maker: text('maker').notNull(),
    model: text('model'),
    submittalRevisionId: uuid('submittal_revision_id').notNull(),
    acceptedBy: uuid('accepted_by').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('accepted_equals_revision_uq').on(table.tenantId, table.submittalRevisionId),
    revisionKey(table, 'accepted_equals'),
    systemKey(table, 'accepted_equals'),
    foreignKey({
      name: 'accepted_equals_accepted_by_fk',
      columns: [table.tenantId, table.acceptedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scopeOf(table),
      withCheck: scopeOf(table),
    }),
    pgPolicy('accepted_equal_issuer_insert', {
      as: 'restrictive',
      to: 'pm_app',
      for: 'insert',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${writesForAConsultant}`,
    }),
    ...grtWritePolicies(),
  ],
).enableRLS();
