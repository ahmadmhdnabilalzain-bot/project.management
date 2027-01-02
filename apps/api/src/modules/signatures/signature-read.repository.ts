import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  grtSignatureEvent,
  grtSignatureSupersession,
  grtSignedSubject,
} from './signature-evidence.schema.js';

/**
 * What a reader of a signature gets: who signed, for which company, when and what. The device,
 * address, session and login columns are evidence for an audit and are not in this list; a new
 * column stays private until it is added here.
 */
const readColumns = {
  signatureId: grtSignatureEvent.id,
  kind: grtSignatureEvent.kind,
  level: grtSignatureEvent.level,
  recordType: grtSignatureEvent.recordType,
  recordId: grtSignatureEvent.recordId,
  signerUserId: grtSignatureEvent.signerUserId,
  signerOrganisationId: grtSignatureEvent.signerOrganisationId,
  roleKey: grtSignatureEvent.roleKey,
  actingForUserId: grtSignatureEvent.actingForUserId,
  intentCode: grtSignatureEvent.intentCode,
  intentVersion: grtSignatureEvent.intentVersion,
  signedAt: grtSignatureEvent.signedAt,
  statementSha256: grtSignatureEvent.statementSha256,
  evidenceSha256: grtSignatureEvent.evidenceSha256,
  supersededById: grtSignatureSupersession.supersededByEventId,
};

/** The signatures of one record the caller's company holds, oldest first. */
export async function listSignatures(
  tx: TenantTransaction,
  record: { readonly recordType: string; readonly recordId: string },
) {
  return tx
    .select(readColumns)
    .from(grtSignatureEvent)
    .leftJoin(
      grtSignatureSupersession,
      and(
        eq(grtSignatureSupersession.tenantId, grtSignatureEvent.tenantId),
        eq(grtSignatureSupersession.signatureEventId, grtSignatureEvent.id),
      ),
    )
    .where(
      and(
        eq(grtSignatureEvent.recordType, record.recordType),
        eq(grtSignatureEvent.recordId, record.recordId),
      ),
    )
    .orderBy(asc(grtSignatureEvent.signedAt), asc(grtSignatureEvent.id));
}

/**
 * The signature a decision was made with: who signed, when, and the hash of its sealed evidence.
 * Undefined for a row that is not there, is not a signature, or the caller's company cannot read.
 */
export async function findDecisionSignature(tx: TenantTransaction, signatureId: string) {
  const [found] = await tx
    .select({
      signerUserId: grtSignatureEvent.signerUserId,
      roleKey: grtSignatureEvent.roleKey,
      signedAt: grtSignatureEvent.signedAt,
      evidenceSha256: grtSignatureEvent.evidenceSha256,
    })
    .from(grtSignatureEvent)
    .where(and(eq(grtSignatureEvent.id, signatureId), eq(grtSignatureEvent.kind, 'signature')));
  return found;
}

/** A signature as it is found from a file: where it belongs and the step it was made on. */
const foundColumns = {
  signatureId: grtSignatureEvent.id,
  recordType: grtSignatureEvent.recordType,
  recordId: grtSignatureEvent.recordId,
  statement: grtSignatureEvent.statement,
  signedAt: grtSignatureEvent.signedAt,
};

/** The signatures of this project that cover a file of these bytes, newest first. */
export async function signaturesCovering(
  tx: TenantTransaction,
  { projectId, sha256 }: { readonly projectId: string; readonly sha256: string },
) {
  return tx
    .select(foundColumns)
    .from(grtSignatureEvent)
    .innerJoin(grtSignedSubject, eq(grtSignedSubject.id, grtSignatureEvent.subjectId))
    .where(
      and(
        eq(grtSignatureEvent.projectId, projectId),
        sql`${grtSignedSubject.attachmentManifest} @> ${JSON.stringify([{ sha256 }])}::jsonb`,
      ),
    )
    .orderBy(desc(grtSignatureEvent.signedAt), desc(grtSignatureEvent.id));
}

/** The signatures of one record, as `signaturesCovering` gives them. */
export async function signaturesOnRecord(
  tx: TenantTransaction,
  record: { readonly projectId: string; readonly recordType: string; readonly recordId: string },
) {
  return tx
    .select(foundColumns)
    .from(grtSignatureEvent)
    .where(
      and(
        eq(grtSignatureEvent.projectId, record.projectId),
        eq(grtSignatureEvent.recordType, record.recordType),
        eq(grtSignatureEvent.recordId, record.recordId),
      ),
    )
    .orderBy(desc(grtSignatureEvent.signedAt), desc(grtSignatureEvent.id));
}
