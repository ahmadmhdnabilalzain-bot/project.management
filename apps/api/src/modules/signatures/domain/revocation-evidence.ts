/**
 * What is sealed when a signature is revoked, and the check of that seal. Its own domain prefix:
 * the seal of a revocation can never pass for the seal of a signature, or the other way.
 */
import { createPublicKey, verify } from 'node:crypto';
import { canonicalBytes, sha256Hex, type StoredKey } from '@pm/signature-core';
import { z } from 'zod';

const DOMAIN = 'pm-signature-revocation:v1';
const ed25519Jwk = z.object({ kty: z.literal('OKP'), crv: z.literal('Ed25519'), x: z.string() });

export interface RevocationFacts {
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly signatureEventId: string;
  /** Ties the revocation to the very evidence it takes back. */
  readonly signatureEvidenceSha256: string;
  readonly reasonCode: string;
  readonly revokedBy: string;
  readonly revokedByOrganisationId: string;
  readonly secondApproverId: string | null;
  readonly revokedAt: string;
}

export const revocationBytes = (facts: RevocationFacts): Uint8Array =>
  canonicalBytes({ v: 1, kind: 'revocation', ...facts });

export function revocationMessage(statement: Uint8Array): Uint8Array {
  return Buffer.concat([Buffer.from(`${DOMAIN}\0`, 'utf8'), statement]);
}

export interface SealedRevocation {
  readonly facts: RevocationFacts;
  readonly statement: Buffer;
  readonly evidenceSha256: string;
  readonly sealSignature: Buffer;
}

/**
 * Whether the stored row is still what was sealed: the bytes say what the columns say, and the
 * seal is the key's. False for anything else, a key that is not there included.
 */
export function revocationIntact(sealed: SealedRevocation, key: StoredKey | null): boolean {
  const { facts, statement, evidenceSha256, sealSignature } = sealed;
  if (key === null) return false;
  if (sha256Hex(statement) !== evidenceSha256) return false;
  if (!statement.equals(Buffer.from(revocationBytes(facts)))) return false;
  const jwk = ed25519Jwk.safeParse(key.publicKey);
  if (!jwk.success) return false;
  const publicKey = createPublicKey({ key: jwk.data, format: 'jwk' });
  return verify(null, revocationMessage(statement), publicKey, sealSignature);
}
