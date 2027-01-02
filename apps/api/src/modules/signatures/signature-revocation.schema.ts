/**
 * Revoking a signature (design 6 and 10): the sealed revocation, and before it the first person's
 * request where two are needed. In the class of the signed record, as the signature is. Both are
 * append-only, by grants and triggers. No free text: a record every party reads holds none.
 */
import { sql } from 'drizzle-orm';
import { check, foreignKey, pgPolicy, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from '../../platform/database/schema/current-scope.js';
import { APP_ROLE } from '../../platform/grants/grant-roles.js';
import { grtSatellitePolicies } from '../../platform/grants/grt-table.js';
import {
  bytea,
  bytesMatch,
  instant,
  projectPolicies,
  type RowPolicies,
  scopeColumns,
  scopeConstraints,
} from './signature-evidence.rules.js';
import { grtSignatureEvent, signatureEvent } from './signature-evidence.schema.js';
import { signatureKey } from './signature-key.schema.js';

const REASONS = sql.raw(
  "('signed_in_error', 'account_compromised', 'authority_withdrawn', 'fraud_suspected')",
);

/**
 * The records one person revokes: they carry no amount. The database asks a second person for every
 * other record type, so a new one that states `revocationApprovals: 1` has to be added here.
 */
const ONE_PERSON_RECORDS = sql.raw("('submittal', 'form_submission')");

/** The two tables of one set, over the events of the same set. */
function revocationTables(
  prefix: 'grt_' | '',
  events: typeof signatureEvent,
  rowPolicies: RowPolicies,
) {
  const eventsName = `${prefix}signature_event`;
  const names: Record<'request' | 'revocation', string> = {
    request: `${prefix}signature_revocation_request`,
    revocation: `${prefix}signature_revocation`,
  };

  const onEvent = (name: string, table: Parameters<typeof scopeConstraints>[1], id: AnyId) =>
    foreignKey({
      name: `${name}_event_fk`,
      columns: [table.tenantId, table.projectId, id, table.recordType, table.recordId],
      foreignColumns: [
        events.tenantId,
        events.projectId,
        events.id,
        events.recordType,
        events.recordId,
      ],
    }).onDelete('restrict');

  /**
   * On top of the grant: a company writes only in its own name, about a signature its own company
   * made, and the signer is none of the people it names.
   */
  const ownSignature = (
    tenantId: AnyId,
    eventId: AnyId,
    byOrganisation: AnyId,
    ...people: AnyId[]
  ) =>
    pgPolicy('signature_own_company_insert', {
      as: 'restrictive',
      for: 'insert',
      to: APP_ROLE,
      withCheck: sql`${byOrganisation} = ${currentPartyOrgId} and exists (select 1 from ${sql.raw(eventsName)} e where e.tenant_id = ${tenantId} and e.id = ${eventId} and e.signer_org_id = ${currentPartyOrgId}${sql.join(
        people.map((person) => sql` and e.signer_user_id is distinct from ${person}`),
        sql``,
      )})`,
    });

  const request = pgTable(
    names.request,
    {
      ...scopeColumns(),
      signatureEventId: uuid('signature_event_id').notNull(),
      reasonCode: text('reason_code').notNull(),
      requestedBy: uuid('requested_by').notNull(),
      requestedByOrganisationId: uuid('requested_by_org_id').notNull(),
      requestedAt: instant('requested_at').notNull().defaultNow(),
    },
    (table) => [
      unique(`${names.request}_once_uq`).on(
        table.tenantId,
        table.signatureEventId,
        table.reasonCode,
        table.requestedBy,
      ),
      onEvent(names.request, table, table.signatureEventId),
      check(`${names.request}_reason`, sql`${table.reasonCode} in ${REASONS}`),
      ownSignature(
        table.tenantId,
        table.signatureEventId,
        table.requestedByOrganisationId,
        table.requestedBy,
      ),
      ...scopeConstraints(names.request, table, rowPolicies),
    ],
  ).enableRLS();

  const revocation = pgTable(
    names.revocation,
    {
      ...scopeColumns(),
      signatureEventId: uuid('signature_event_id').notNull(),
      reasonCode: text('reason_code').notNull(),
      revokedBy: uuid('revoked_by').notNull(),
      revokedByOrganisationId: uuid('revoked_by_org_id').notNull(),
      secondApproverId: uuid('second_approver_id'),
      revokedAt: instant('revoked_at').notNull(),
      /** The canonical bytes that were sealed. */
      statement: bytea('statement_json').notNull(),
      evidenceSha256: text('evidence_sha256').notNull(),
      sealKid: text('seal_kid').notNull(),
      sealSignature: bytea('seal_signature').notNull(),
    },
    (table) => [
      unique(`${names.revocation}_once_uq`).on(table.tenantId, table.signatureEventId),
      onEvent(names.revocation, table, table.signatureEventId),
      foreignKey({
        name: `${names.revocation}_seal_key_fk`,
        columns: [table.tenantId, table.sealKid],
        foreignColumns: [signatureKey.tenantId, signatureKey.kid],
      }).onDelete('restrict'),
      check(`${names.revocation}_reason`, sql`${table.reasonCode} in ${REASONS}`),
      check(`${names.revocation}_two_people`, sql`${table.secondApproverId} <> ${table.revokedBy}`),
      check(
        `${names.revocation}_second_person`,
        sql`${table.recordType} in ${ONE_PERSON_RECORDS} or ${table.secondApproverId} is not null`,
      ),
      check(`${names.revocation}_digest`, bytesMatch(table.statement, table.evidenceSha256)),
      check(`${names.revocation}_seal`, sql`octet_length(${table.sealSignature}) = 64`),
      ownSignature(
        table.tenantId,
        table.signatureEventId,
        table.revokedByOrganisationId,
        table.revokedBy,
        table.secondApproverId,
      ),
      ...scopeConstraints(names.revocation, table, rowPolicies),
    ],
  ).enableRLS();

  return { request, revocation };
}

type AnyId = Parameters<typeof bytesMatch>[0];

export const { request: grtSignatureRevocationRequest, revocation: grtSignatureRevocation } =
  revocationTables('grt_', grtSignatureEvent, grtSatellitePolicies);

export const { request: signatureRevocationRequest, revocation: signatureRevocation } =
  revocationTables('', signatureEvent, projectPolicies);
