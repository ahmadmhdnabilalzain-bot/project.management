import type { StoredKey } from '@pm/signature-core';
import { and, desc, eq, lt } from 'drizzle-orm';
import { CRYPTO_ERROR_REASONS, CryptoError } from '../../platform/crypto/crypto.errors.js';
import type { PersonDataKeys } from '../../platform/crypto/person-data-keys.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ColumnKey, StoredSignature } from './domain/verify-stored.js';
import { prvSignatureDetail } from './signature-detail.schema.js';
import {
  grtSignatureEvent,
  grtSignatureSupersession,
  grtSignedSubject,
} from './signature-evidence.schema.js';
import { signatureKey } from './signature-key.schema.js';

/**
 * What the verifier reads of one signature: input to a check on the server, never a response (the
 * statement names the signer's login). Undefined when the caller's company cannot see it.
 */
export async function loadStoredSignature(
  tx: TenantTransaction,
  signatureId: string,
): Promise<StoredSignature | undefined> {
  const [row] = await tx
    .select({ event: grtSignatureEvent, subject: grtSignedSubject })
    .from(grtSignatureEvent)
    .innerJoin(grtSignedSubject, eq(grtSignedSubject.id, grtSignatureEvent.subjectId))
    .where(eq(grtSignatureEvent.id, signatureId));
  if (row === undefined) return undefined;
  const { event } = row;
  const [detail] = await tx
    .select()
    .from(prvSignatureDetail)
    .where(eq(prvSignatureDetail.signatureEventId, signatureId));
  const earlier = await tx
    .select({
      envelope: grtSignatureEvent.envelope,
      organisationId: grtSignatureEvent.signerOrganisationId,
      organisationName: organisations.legalNameEn,
      evidenceSha256: grtSignatureEvent.evidenceSha256,
      signedAt: grtSignatureEvent.signedAt,
    })
    .from(grtSignatureEvent)
    .innerJoin(organisations, eq(organisations.id, grtSignatureEvent.signerOrganisationId))
    .where(
      and(
        eq(grtSignatureEvent.recordType, event.recordType),
        eq(grtSignatureEvent.recordId, event.recordId),
        lt(grtSignatureEvent.signedAt, event.signedAt),
      ),
    )
    .orderBy(desc(grtSignatureEvent.signedAt));
  const [superseded] = await tx
    .select({ by: grtSignatureSupersession.supersededByEventId })
    .from(grtSignatureSupersession)
    .where(eq(grtSignatureSupersession.signatureEventId, signatureId));
  return {
    ...row,
    detail,
    earlierEnvelopes: earlier.map((link) => link.envelope),
    earlierSigners: earlier.map(({ envelope: _envelope, ...signer }) => signer),
    supersededById: superseded?.by ?? null,
    key: await loadKey(tx, event.sealKid),
  };
}

async function loadKey(tx: TenantTransaction, kid: string): Promise<StoredKey | null> {
  const [key] = await tx.select().from(signatureKey).where(eq(signatureKey.kid, kid));
  if (key === undefined) return null;
  return {
    kid: key.kid,
    publicKey: { kty: 'OKP', crv: 'Ed25519', x: key.publicKey },
    status: key.status,
    retiredAt: key.retiredAt?.toISOString() ?? null,
    compromisedAt: key.compromisedAt?.toISOString() ?? null,
  };
}

/** The data key of a signer's column HMACs, telling an erased key from one that did not answer. */
export function columnKeyFrom(keys: PersonDataKeys, tx: TenantTransaction) {
  return async (keyId: string, userId: string): Promise<ColumnKey> => {
    try {
      const key = await keys.byKeyId(tx, keyId, userId);
      return { status: 'ok', value: key.keyMaterial };
    } catch (error) {
      if (!(error instanceof CryptoError)) throw error;
      if (error.reason === CRYPTO_ERROR_REASONS.dataKeyDestroyed) {
        return { status: 'withheld', reason: 'erased' };
      }
      return { status: 'unavailable', reason: error.reason };
    }
  };
}
