import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from '../../platform/database/schema/current-scope.js';
import { projects } from '../../platform/database/schema/projects.js';
import { tenants } from '../../platform/database/schema/tenants.js';
import { APP_ROLE } from '../../platform/grants/grant-roles.js';
import { grtSatellitePolicies } from '../../platform/grants/grt-table.js';
import { signatureKey } from './signature-key.schema.js';

/**
 * The evidence of a signature on a GRT record (signatures design 10): the challenge, what was
 * signed, the sealed event, and which event replaced which. Every row names its record, and is
 * visible to the companies that hold that record. All but the challenge are append-only, by
 * grants and by triggers in the migration.
 */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** The keys every table here has: its own, its scope and the record it belongs to. */
const scopeColumns = () => ({
  id: uuid('id').notNull(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
});

const instant = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const isSha256 = (column: AnyPgColumn) => sql`${column} ~ '^[0-9a-f]{64}$'`;

interface ScopeTable {
  readonly id: AnyPgColumn;
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly recordType: AnyPgColumn;
  readonly recordId: AnyPgColumn;
}

/** On top of the grant: a company writes a row only in its own name. */
const ownNameOnInsert = (column: AnyPgColumn) =>
  pgPolicy('signature_own_company_insert', {
    as: 'restrictive',
    for: 'insert',
    to: APP_ROLE,
    withCheck: sql`${column} = ${currentPartyOrgId}`,
  });

/** On top of the grant: a row only its own company reads and changes. */
const privateTo = (column: AnyPgColumn) =>
  (['select', 'update'] as const).map((command) =>
    pgPolicy(`signature_own_company_${command}`, {
      as: 'restrictive',
      for: command,
      to: APP_ROLE,
      using: sql`${column} = ${currentPartyOrgId}`,
    }),
  );

/**
 * On top of the grant: a company marks only its own signature as replaced, and only by another of
 * its own (design 6: the same step or role). Holding the record is not enough.
 */
const ownSignaturesOnly = (
  tenant: AnyPgColumn,
  replaced: AnyPgColumn,
  replacement: AnyPgColumn,
) => {
  const isOwn = (event: AnyPgColumn) =>
    sql`exists (select 1 from grt_signature_event e where e.tenant_id = ${tenant} and e.id = ${event} and e.signer_org_id = ${currentPartyOrgId})`;
  return pgPolicy('signature_own_company_insert', {
    as: 'restrictive',
    for: 'insert',
    to: APP_ROLE,
    withCheck: sql`${isOwn(replaced)} and ${isOwn(replacement)}`,
  });
};

const scopeConstraints = (name: string, table: ScopeTable) => [
  primaryKey({ name: `${name}_pk`, columns: [table.tenantId, table.id] }),
  foreignKey({
    name: `${name}_project_fk`,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [projects.tenantId, projects.id],
  }).onDelete('restrict'),
  ...grtSatellitePolicies(table),
];

export const grtSignatureChallenge = pgTable(
  'grt_signature_challenge',
  {
    ...scopeColumns(),
    userId: uuid('user_id').notNull(),
    organisationId: uuid('org_id').notNull(),
    sidHash: text('sid_hash').notNull(),
    expectedVersion: bigint('expected_version', { mode: 'number' }).notNull(),
    subjectSha256: text('subject_sha256').notNull(),
    context: jsonb('context').notNull(),
    intentCode: text('intent_code').notNull(),
    intentVersion: integer('intent_version').notNull(),
    expiresAt: instant('expires_at').notNull(),
    consumedAt: instant('consumed_at'),
    consumedByEventId: uuid('consumed_by_event_id'),
  },
  (table) => [
    check('grt_signature_challenge_digest', isSha256(table.subjectSha256)),
    check(
      'grt_signature_challenge_consumed',
      sql`(${table.consumedAt} is null) = (${table.consumedByEventId} is null)`,
    ),
    index('grt_signature_challenge_expiry_idx').on(table.tenantId, table.expiresAt),
    // A challenge holds a session hash and what one company was shown: it is nobody else's.
    ownNameOnInsert(table.organisationId),
    ...privateTo(table.organisationId),
    ...scopeConstraints('grt_signature_challenge', table),
  ],
).enableRLS();

export const grtSignedSubject = pgTable(
  'grt_signed_subject',
  {
    ...scopeColumns(),
    recordVersion: bigint('record_version', { mode: 'number' }).notNull(),
    snapshotSchemaVersion: integer('snapshot_schema_version').notNull(),
    /** The canonical bytes that were shown, kept so a later check can recompute the hash. */
    snapshot: bytea('snapshot').notNull(),
    snapshotSha256: text('snapshot_sha256').notNull(),
    attachmentManifest: jsonb('attachment_manifest').notNull(),
  },
  (table) => [
    unique('grt_signed_subject_record_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.recordType,
      table.recordId,
    ),
    check('grt_signed_subject_digest', isSha256(table.snapshotSha256)),
    ...scopeConstraints('grt_signed_subject', table),
  ],
).enableRLS();

export const grtSignatureEvent = pgTable(
  'grt_signature_event',
  {
    ...scopeColumns(),
    kind: text('kind').notNull(),
    level: text('level').notNull(),
    subjectId: uuid('subject_id').notNull(),
    signerUserId: uuid('signer_user_id').notNull(),
    signerOrganisationId: uuid('signer_org_id').notNull(),
    roleKey: text('role_key').notNull(),
    actingForUserId: uuid('acting_for_user_id'),
    idpIssuer: text('idp_issuer').notNull(),
    idpSub: text('idp_sub').notNull(),
    intentCode: text('intent_code').notNull(),
    intentVersion: integer('intent_version').notNull(),
    statement: bytea('statement_json').notNull(),
    statementSha256: text('statement_sha256').notNull(),
    signedAt: instant('signed_at').notNull(),
    authTime: instant('auth_time').notNull(),
    acr: text('acr').notNull(),
    issuerClass: text('issuer_class').notNull(),
    stepupRef: text('stepup_ref'),
    channel: text('channel').notNull(),
    appVersion: text('app_version'),
    userAgentClass: text('ua_class').notNull(),
    ipTruncated: text('ip_trunc'),
    /** Sealed under the signer's own data key, so that erasure destroys the key, not the row. */
    ipEncrypted: bytea('ip_enc'),
    installIdHmac: text('install_id_hmac'),
    sidHash: text('sid_hash').notNull(),
    deviceTime: instant('device_time'),
    geoEncrypted: bytea('geo_enc'),
    signerSnapshotEncrypted: bytea('signer_snapshot_enc').notNull(),
    markKind: text('mark_kind').notNull(),
    markSha256: text('mark_sha256'),
    previousEvidenceSha256: text('prev_evidence_sha256'),
    evidenceSha256: text('evidence_sha256').notNull(),
    sealKid: text('seal_kid').notNull(),
    sealSignature: bytea('seal_signature').notNull(),
    challengeId: uuid('challenge_id').notNull(),
    columnsHmac: jsonb('columns_hmac').notNull(),
  },
  (table) => [
    unique('grt_signature_event_record_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.recordType,
      table.recordId,
    ),
    unique('grt_signature_event_evidence_uq').on(
      table.tenantId,
      table.recordType,
      table.recordId,
      table.evidenceSha256,
    ),
    // One first signature per record, and one after each: two commits cannot both extend the head.
    unique('grt_signature_event_chain_uq')
      .on(table.tenantId, table.recordType, table.recordId, table.previousEvidenceSha256)
      .nullsNotDistinct(),
    unique('grt_signature_event_challenge_uq').on(table.tenantId, table.challengeId),
    foreignKey({
      name: 'grt_signature_event_subject_fk',
      columns: [table.tenantId, table.projectId, table.subjectId, table.recordType, table.recordId],
      foreignColumns: [
        grtSignedSubject.tenantId,
        grtSignedSubject.projectId,
        grtSignedSubject.id,
        grtSignedSubject.recordType,
        grtSignedSubject.recordId,
      ],
    }).onDelete('restrict'),
    // The chain links only to evidence that exists on the same record.
    foreignKey({
      name: 'grt_signature_event_previous_fk',
      columns: [table.tenantId, table.recordType, table.recordId, table.previousEvidenceSha256],
      foreignColumns: [table.tenantId, table.recordType, table.recordId, table.evidenceSha256],
    }).onDelete('restrict'),
    check(
      'grt_signature_event_not_own_previous',
      sql`${table.previousEvidenceSha256} <> ${table.evidenceSha256}`,
    ),
    foreignKey({
      name: 'grt_signature_event_seal_key_fk',
      columns: [table.tenantId, table.sealKid],
      foreignColumns: [signatureKey.tenantId, signatureKey.kid],
    }).onDelete('restrict'),
    ownNameOnInsert(table.signerOrganisationId),
    check(
      'grt_signature_event_kind',
      sql`${table.kind} in ('signature', 'acknowledgement', 'stamp_application')`,
    ),
    check('grt_signature_event_level', sql`${table.level} = 'basic'`),
    check('grt_signature_event_acr', sql`${table.acr} in ('pm-password', 'pm-mfa')`),
    check('grt_signature_event_issuer', sql`${table.issuerClass} = 'platform'`),
    check('grt_signature_event_channel', sql`${table.channel} in ('web_bff', 'mobile_bearer')`),
    check('grt_signature_event_mark', sql`${table.markKind} in ('drawn', 'typed', 'none')`),
    check('grt_signature_event_statement_digest', isSha256(table.statementSha256)),
    check('grt_signature_event_evidence_digest', isSha256(table.evidenceSha256)),
    ...scopeConstraints('grt_signature_event', table),
  ],
).enableRLS();

export const grtSignatureSupersession = pgTable(
  'grt_signature_supersession',
  {
    ...scopeColumns(),
    signatureEventId: uuid('signature_event_id').notNull(),
    supersededByEventId: uuid('superseded_by_event_id').notNull(),
    at: instant('at').notNull().defaultNow(),
  },
  (table) => [
    unique('grt_signature_supersession_once_uq').on(table.tenantId, table.signatureEventId),
    ...(
      [
        ['event', table.signatureEventId],
        ['replacement', table.supersededByEventId],
      ] as const
    ).map(([name, eventId]) =>
      foreignKey({
        name: `grt_signature_supersession_${name}_fk`,
        columns: [table.tenantId, table.projectId, eventId, table.recordType, table.recordId],
        foreignColumns: [
          grtSignatureEvent.tenantId,
          grtSignatureEvent.projectId,
          grtSignatureEvent.id,
          grtSignatureEvent.recordType,
          grtSignatureEvent.recordId,
        ],
      }).onDelete('restrict'),
    ),
    check(
      'grt_signature_supersession_not_itself',
      sql`${table.signatureEventId} <> ${table.supersededByEventId}`,
    ),
    ownSignaturesOnly(table.tenantId, table.signatureEventId, table.supersededByEventId),
    ...scopeConstraints('grt_signature_supersession', table),
  ],
).enableRLS();
