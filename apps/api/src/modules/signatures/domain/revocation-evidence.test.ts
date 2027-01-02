import { generateKeyPairSync, sign } from 'node:crypto';
import type { StoredKey } from '@pm/signature-core';
import { sha256Hex } from '@pm/signature-core';
import { describe, expect, it } from 'vitest';
import {
  type RevocationFacts,
  revocationBytes,
  revocationIntact,
  revocationMessage,
} from './revocation-evidence.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const key: StoredKey = {
  kid: 'k1',
  publicKey: { kty: 'OKP', crv: 'Ed25519', x: publicKey.export({ format: 'jwk' }).x ?? '' },
  status: 'active',
  retiredAt: null,
  compromisedAt: null,
};
const facts: RevocationFacts = {
  tenantId: 't',
  projectId: 'p',
  recordType: 'submittal',
  recordId: 'r',
  signatureEventId: 's',
  signatureEvidenceSha256: 'a'.repeat(64),
  reasonCode: 'signed_in_error',
  revokedBy: 'u',
  revokedByOrganisationId: 'o',
  secondApproverId: null,
  revokedAt: '2027-01-01T00:00:00.000Z',
};
const statement = Buffer.from(revocationBytes(facts));
const sealed = {
  facts,
  statement,
  evidenceSha256: sha256Hex(statement),
  sealSignature: sign(null, revocationMessage(statement), privateKey),
};

describe('a stored revocation', () => {
  it('is intact as it was sealed', () => {
    expect(revocationIntact(sealed, key)).toBe(true);
  });

  it.each([
    ['a column that says another reason', { facts: { ...facts, reasonCode: 'fraud_suspected' } }],
    ['another digest', { evidenceSha256: 'b'.repeat(64) }],
    ['another seal', { sealSignature: Buffer.alloc(64) }],
  ])('is not intact with %s', (_case, changes) => {
    expect(revocationIntact({ ...sealed, ...changes }, key)).toBe(false);
  });

  it('is not intact when its key is not there', () => {
    expect(revocationIntact(sealed, null)).toBe(false);
  });

  it('cannot be sealed as a signature is', () => {
    const other = sign(null, statement, privateKey);
    expect(revocationIntact({ ...sealed, sealSignature: other }, key)).toBe(false);
  });
});
