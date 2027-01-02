import { and, asc, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type EvidenceTables, findInEither, fromBoth } from './evidence-tables.js';

/**
 * What a reader of a signature gets: who signed, for which company, when and what. The device,
 * address, session and login columns are evidence for an audit and are not in this list; a new
 * column stays private until it is added here.
 */
const readColumns = ({ event, supersession }: EvidenceTables) => ({
  signatureId: event.id,
  kind: event.kind,
  level: event.level,
  recordType: event.recordType,
  recordId: event.recordId,
  signerUserId: event.signerUserId,
  signerOrganisationId: event.signerOrganisationId,
  roleKey: event.roleKey,
  actingForUserId: event.actingForUserId,
  intentCode: event.intentCode,
  intentVersion: event.intentVersion,
  signedAt: event.signedAt,
  statementSha256: event.statementSha256,
  evidenceSha256: event.evidenceSha256,
  supersededById: supersession.supersededByEventId,
});

/** The signatures of one record the caller's company holds, oldest first. */
export async function listSignatures(
  tx: TenantTransaction,
  record: { readonly recordType: string; readonly recordId: string },
) {
  return fromBoth((tables) => {
    const { event, supersession } = tables;
    return tx
      .select(readColumns(tables))
      .from(event)
      .leftJoin(
        supersession,
        and(eq(supersession.tenantId, event.tenantId), eq(supersession.signatureEventId, event.id)),
      )
      .where(and(eq(event.recordType, record.recordType), eq(event.recordId, record.recordId)))
      .orderBy(asc(event.signedAt), asc(event.id));
  });
}

/**
 * The signature a decision was made with: who signed, when, and the hash of its sealed evidence.
 * Undefined for a row that is not there, is not a signature, or the caller's company cannot read.
 */
export async function findDecisionSignature(tx: TenantTransaction, signatureId: string) {
  const found = await findInEither(async ({ event }) => {
    const [row] = await tx
      .select({
        signerUserId: event.signerUserId,
        roleKey: event.roleKey,
        signedAt: event.signedAt,
        evidenceSha256: event.evidenceSha256,
      })
      .from(event)
      .where(and(eq(event.id, signatureId), eq(event.kind, 'signature')));
    return row;
  });
  return found?.row;
}

/** A signature as it is found from a file: where it belongs and the step it was made on. */
const foundColumns = ({ event }: EvidenceTables) => ({
  signatureId: event.id,
  recordType: event.recordType,
  recordId: event.recordId,
  statement: event.statement,
  signedAt: event.signedAt,
});

interface Found {
  readonly signedAt: Date;
  readonly signatureId: string;
}

const newestFirst = (a: Found, b: Found) =>
  b.signedAt.getTime() - a.signedAt.getTime() || b.signatureId.localeCompare(a.signatureId);

/** The signatures of this project that cover a file of these bytes, newest first. */
export async function signaturesCovering(
  tx: TenantTransaction,
  { projectId, sha256 }: { readonly projectId: string; readonly sha256: string },
) {
  const found = await fromBoth((tables) => {
    const { event, signedSubject } = tables;
    return tx
      .select(foundColumns(tables))
      .from(event)
      .innerJoin(signedSubject, eq(signedSubject.id, event.subjectId))
      .where(
        and(
          eq(event.projectId, projectId),
          sql`${signedSubject.attachmentManifest} @> ${JSON.stringify([{ sha256 }])}::jsonb`,
        ),
      );
  });
  return found.sort(newestFirst);
}

/** The signatures of one record, as `signaturesCovering` gives them. */
export async function signaturesOnRecord(
  tx: TenantTransaction,
  record: { readonly projectId: string; readonly recordType: string; readonly recordId: string },
) {
  const found = await fromBoth((tables) => {
    const { event } = tables;
    return tx
      .select(foundColumns(tables))
      .from(event)
      .where(
        and(
          eq(event.projectId, record.projectId),
          eq(event.recordType, record.recordType),
          eq(event.recordId, record.recordId),
        ),
      );
  });
  return found.sort(newestFirst);
}
