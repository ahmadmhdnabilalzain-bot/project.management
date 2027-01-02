import type { StoredKey } from '@pm/signature-core';
import { and, desc, eq, lt } from 'drizzle-orm';
import { CRYPTO_ERROR_REASONS, CryptoError } from '../../platform/crypto/crypto.errors.js';
import type { PersonDataKeys } from '../../platform/crypto/person-data-keys.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ColumnKey, StoredSignature } from './domain/verify-stored.js';
import { type EvidenceTables, findInEither } from './evidence-tables.js';
import { signatureKey } from './signature-key.schema.js';
import { findRevocation } from './signature-revocation.repository.js';

/**
 * What the verifier reads of one signature: input to a check on the server, never a response (the
 * statement names the signer's login). Undefined when the caller's company cannot see it.
 */
export async function loadStoredSignature(
  tx: TenantTransaction,
  signatureId: string,
): Promise<StoredSignature | undefined> {
  const found = await findInEither(async ({ event, signedSubject }) => {
    const [match] = await tx
      .select({ event, subject: signedSubject })
      .from(event)
      .innerJoin(signedSubject, eq(signedSubject.id, event.subjectId))
      .where(eq(event.id, signatureId));
    return match;
  });
  if (found === undefined) return undefined;
  const { tables, row } = found;
  const { event } = row;
  const [detail] = await tx
    .select()
    .from(tables.detail)
    .where(eq(tables.detail.signatureEventId, signatureId));
  const earlier = await tx
    .select({
      envelope: tables.event.envelope,
      organisationId: tables.event.signerOrganisationId,
      organisationName: organisations.legalNameEn,
      evidenceSha256: tables.event.evidenceSha256,
      signedAt: tables.event.signedAt,
    })
    .from(tables.event)
    .innerJoin(organisations, eq(organisations.id, tables.event.signerOrganisationId))
    .where(
      and(
        eq(tables.event.recordType, event.recordType),
        eq(tables.event.recordId, event.recordId),
        lt(tables.event.signedAt, event.signedAt),
      ),
    )
    .orderBy(desc(tables.event.signedAt));
  const [superseded] = await tx
    .select({ by: tables.supersession.supersededByEventId })
    .from(tables.supersession)
    .where(eq(tables.supersession.signatureEventId, signatureId));
  return {
    ...row,
    detail,
    earlierEnvelopes: earlier.map((link) => link.envelope),
    earlierSigners: earlier.map(({ envelope: _envelope, ...signer }) => signer),
    supersededById: superseded?.by ?? null,
    revocation: await revocationWithKey(tx, tables, event),
    key: await loadKey(tx, event.sealKid),
  };
}

async function revocationWithKey(
  tx: TenantTransaction,
  tables: EvidenceTables,
  event: { readonly id: string; readonly evidenceSha256: string },
): Promise<StoredSignature['revocation']> {
  const sealed = await findRevocation(tx, tables, event);
  return sealed === undefined ? null : { sealed, key: await loadKey(tx, sealed.sealKid) };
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
