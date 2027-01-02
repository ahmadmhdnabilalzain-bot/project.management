import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtSatellitePolicies } from '../../platform/grants/grt-table.js';
import {
  bytea,
  bytesMatch,
  instant,
  isSha256,
  ownNameOnInsert,
  ownSignaturesOnly,
  privateTo,
  projectPolicies,
  type RowPolicies,
  scopeColumns,
  scopeConstraints,
  sealedChecks,
} from './signature-evidence.rules.js';
import { signatureKey } from './signature-key.schema.js';

/**
 * The evidence of a signature (signatures design 10), in the class of the signed record: `grt_*`
 * for a record shared by grant, the unprefixed tables for one every party of the project reads
 * (rulings R9 and R9-GRT). Both sets have the same columns and rules, made by `evidenceTables`.
 * The challenge, what was signed, the sealed event and which event replaced which name their
 * record; they carry hashes, never the device or the content. The session, device and network
 * facts, the sealed signer snapshot and the signed bytes are in a PRV table only the signer's
 * company reads. All but the challenge are append-only, by grants and triggers.
 */

/** The four tables of one set, named with `prefix` and policed by `rowPolicies`. */
function evidenceTables(prefix: 'grt_' | '', rowPolicies: RowPolicies) {
  // `string`, so that both sets have one table type and one query serves either.
  const names: Record<'challenge' | 'signedSubject' | 'event' | 'supersession', string> = {
    challenge: `${prefix}signature_challenge`,
    signedSubject: `${prefix}signed_subject`,
    event: `${prefix}signature_event`,
    supersession: `${prefix}signature_supersession`,
  };
  const challenge = pgTable(
    names.challenge,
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
      /** Set by the database (a trigger), so that no caller can stretch the lifetime. */
      createdAt: instant('created_at').notNull().defaultNow(),
    },
    (table) => [
      check(`${names.challenge}_digest`, isSha256(table.subjectSha256)),
      check(`${names.challenge}_sid`, isSha256(table.sidHash)),
      check(
        `${names.challenge}_lifetime`,
        sql`${table.expiresAt} > ${table.createdAt} and ${table.expiresAt} <= ${table.createdAt} + interval '10 minutes'`,
      ),
      check(
        `${names.challenge}_consumed`,
        sql`(${table.consumedAt} is null) = (${table.consumedByEventId} is null)`,
      ),
      index(`${names.challenge}_expiry_idx`).on(table.tenantId, table.expiresAt),
      // A challenge holds a session hash and what one company was shown: it is nobody else's.
      ownNameOnInsert(table.organisationId),
      ...privateTo(table.organisationId),
      ...scopeConstraints(names.challenge, table, rowPolicies),
    ],
  ).enableRLS();

  const signedSubject = pgTable(
    names.signedSubject,
    {
      ...scopeColumns(),
      recordVersion: bigint('record_version', { mode: 'number' }).notNull(),
      snapshotSchemaVersion: integer('snapshot_schema_version').notNull(),
      snapshotSha256: text('snapshot_sha256').notNull(),
      attachmentManifest: jsonb('attachment_manifest').notNull(),
    },
    (table) => [
      unique(`${names.signedSubject}_record_uq`).on(
        table.tenantId,
        table.projectId,
        table.id,
        table.recordType,
        table.recordId,
      ),
      check(`${names.signedSubject}_digest`, isSha256(table.snapshotSha256)),
      ...scopeConstraints(names.signedSubject, table, rowPolicies),
    ],
  ).enableRLS();

  const event = pgTable(
    names.event,
    {
      ...scopeColumns(),
      kind: text('kind').notNull(),
      level: text('level').notNull(),
      subjectId: uuid('subject_id').notNull(),
      signerUserId: uuid('signer_user_id').notNull(),
      signerOrganisationId: uuid('signer_org_id').notNull(),
      roleKey: text('role_key').notNull(),
      actingForUserId: uuid('acting_for_user_id'),
      intentCode: text('intent_code').notNull(),
      intentVersion: integer('intent_version').notNull(),
      /** The canonical bytes that were sealed, kept so that a stored signature can be verified. */
      statement: bytea('statement_json').notNull(),
      statementSha256: text('statement_sha256').notNull(),
      envelope: bytea('envelope_json').notNull(),
      signedAt: instant('signed_at').notNull(),
      authTime: instant('auth_time').notNull(),
      acr: text('acr').notNull(),
      /** The audit event of the step-up that `StepUpCheck.require` returned (RULINGS §21). */
      stepUpEventId: uuid('step_up_event_id').notNull(),
      markKind: text('mark_kind').notNull(),
      markSha256: text('mark_sha256'),
      previousEvidenceSha256: text('prev_evidence_sha256'),
      evidenceSha256: text('evidence_sha256').notNull(),
      sealKid: text('seal_kid').notNull(),
      sealSignature: bytea('seal_signature').notNull(),
      challengeId: uuid('challenge_id').notNull(),
    },
    (table) => [
      unique(`${names.event}_record_uq`).on(
        table.tenantId,
        table.projectId,
        table.id,
        table.recordType,
        table.recordId,
      ),
      unique(`${names.event}_evidence_uq`).on(
        table.tenantId,
        table.recordType,
        table.recordId,
        table.evidenceSha256,
      ),
      // One first signature per record, and one after each: two commits cannot both extend the head.
      unique(`${names.event}_chain_uq`)
        .on(table.tenantId, table.recordType, table.recordId, table.previousEvidenceSha256)
        .nullsNotDistinct(),
      unique(`${names.event}_challenge_uq`).on(table.tenantId, table.challengeId),
      foreignKey({
        name: `${names.event}_subject_fk`,
        columns: [
          table.tenantId,
          table.projectId,
          table.subjectId,
          table.recordType,
          table.recordId,
        ],
        foreignColumns: [
          signedSubject.tenantId,
          signedSubject.projectId,
          signedSubject.id,
          signedSubject.recordType,
          signedSubject.recordId,
        ],
      }).onDelete('restrict'),
      // The chain links only to evidence that exists on the same record.
      foreignKey({
        name: `${names.event}_previous_fk`,
        columns: [table.tenantId, table.recordType, table.recordId, table.previousEvidenceSha256],
        foreignColumns: [table.tenantId, table.recordType, table.recordId, table.evidenceSha256],
      }).onDelete('restrict'),
      check(
        `${names.event}_not_own_previous`,
        sql`${table.previousEvidenceSha256} <> ${table.evidenceSha256}`,
      ),
      foreignKey({
        name: `${names.event}_seal_key_fk`,
        columns: [table.tenantId, table.sealKid],
        foreignColumns: [signatureKey.tenantId, signatureKey.kid],
      }).onDelete('restrict'),
      ownNameOnInsert(table.signerOrganisationId),
      check(
        `${names.event}_kind`,
        sql`${table.kind} in ('signature', 'acknowledgement', 'stamp_application')`,
      ),
      check(`${names.event}_level`, sql`${table.level} = 'basic'`),
      check(`${names.event}_acr`, sql`${table.acr} in ('pm-password', 'pm-mfa')`),
      check(`${names.event}_mark`, sql`${table.markKind} in ('drawn', 'typed', 'none')`),
      check(
        `${names.event}_mark_digest`,
        sql`(${table.markKind} = 'none') = (${table.markSha256} is null) and ${table.markSha256} ~ '^[0-9a-f]{64}$'`,
      ),
      check(`${names.event}_statement_digest`, bytesMatch(table.statement, table.statementSha256)),
      check(`${names.event}_evidence_digest`, bytesMatch(table.envelope, table.evidenceSha256)),
      ...sealedChecks(names.event, table),
      check(`${names.event}_seal`, sql`octet_length(${table.sealSignature}) = 64`),
      ...scopeConstraints(names.event, table, rowPolicies),
    ],
  ).enableRLS();

  const supersession = pgTable(
    names.supersession,
    {
      ...scopeColumns(),
      signatureEventId: uuid('signature_event_id').notNull(),
      supersededByEventId: uuid('superseded_by_event_id').notNull(),
      at: instant('at').notNull().defaultNow(),
    },
    (table) => [
      unique(`${names.supersession}_once_uq`).on(table.tenantId, table.signatureEventId),
      ...(
        [
          ['event', table.signatureEventId],
          ['replacement', table.supersededByEventId],
        ] as const
      ).map(([name, eventId]) =>
        foreignKey({
          name: `${names.supersession}_${name}_fk`,
          columns: [table.tenantId, table.projectId, eventId, table.recordType, table.recordId],
          foreignColumns: [
            event.tenantId,
            event.projectId,
            event.id,
            event.recordType,
            event.recordId,
          ],
        }).onDelete('restrict'),
      ),
      check(
        `${names.supersession}_not_itself`,
        sql`${table.signatureEventId} <> ${table.supersededByEventId}`,
      ),
      ownSignaturesOnly(
        names.event,
        table.tenantId,
        table.signatureEventId,
        table.supersededByEventId,
      ),
      ...scopeConstraints(names.supersession, table, rowPolicies),
    ],
  ).enableRLS();

  return { challenge, signedSubject, event, supersession };
}

export const {
  challenge: grtSignatureChallenge,
  signedSubject: grtSignedSubject,
  event: grtSignatureEvent,
  supersession: grtSignatureSupersession,
} = evidenceTables('grt_', grtSatellitePolicies);

export const {
  challenge: signatureChallenge,
  signedSubject,
  event: signatureEvent,
  supersession: signatureSupersession,
} = evidenceTables('', projectPolicies);
