import { and, asc, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { grtSignatureEvent, grtSignatureSupersession } from './signature-evidence.schema.js';
import { prvSignatureDetail } from './signature-detail.schema.js';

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
 * What the verifier reads of one signature: an input to a check on the server, never a response
 * (the statement names the signer's login).
 */
export async function loadSignatureEvidence(tx: TenantTransaction, signatureId: string) {
  const [row] = await tx
    .select({
      statement: grtSignatureEvent.statement,
      statementSha256: grtSignatureEvent.statementSha256,
      envelope: grtSignatureEvent.envelope,
      evidenceSha256: grtSignatureEvent.evidenceSha256,
      sealSignature: grtSignatureEvent.sealSignature,
    })
    .from(grtSignatureEvent)
    .where(eq(grtSignatureEvent.id, signatureId));
  return row;
}

/** The private half of a signature; undefined for every company but the signer's. */
export async function loadSignatureDetail(tx: TenantTransaction, signatureId: string) {
  const [row] = await tx
    .select()
    .from(prvSignatureDetail)
    .where(eq(prvSignatureDetail.signatureEventId, signatureId));
  return row;
}
