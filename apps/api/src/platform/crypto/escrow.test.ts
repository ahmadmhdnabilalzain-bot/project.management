import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { CRYPTO_ERROR_REASONS } from './crypto.errors.js';
import { EscrowPrivateKey, EscrowPublicKey, generateEscrowKeyPair } from './escrow.js';

let publicKey: EscrowPublicKey;
let privateKey: EscrowPrivateKey;
let publicPem: string;
beforeAll(() => {
  const pair = generateEscrowKeyPair();
  publicPem = pair.publicPem;
  publicKey = EscrowPublicKey.fromPem(pair.publicPem);
  privateKey = EscrowPrivateKey.fromPkcs8(pair.privatePkcs8);
});

const dataKey = randomBytes(32);

describe('escrow copies', () => {
  it('opens with the private half and the same context', () => {
    const copy = publicKey.wrap(dataKey, 'context-a');
    expect(copy.escrowKeyId).toBe(privateKey.id);
    expect(privateKey.unwrap(copy, 'context-a')).toEqual(dataKey);
  });

  it('does not open for another row', () => {
    const copy = publicKey.wrap(dataKey, 'context-a');
    expect(() => privateKey.unwrap(copy, 'context-b')).toThrowError(
      expect.objectContaining({ reason: CRYPTO_ERROR_REASONS.unwrapFailed }) as Error,
    );
  });

  it('says so when the copy was made for another escrow key', () => {
    const copy = { ...publicKey.wrap(dataKey, 'context-a'), escrowKeyId: 'escrow-sha256:other' };
    expect(() => privateKey.unwrap(copy, 'context-a')).toThrowError(
      expect.objectContaining({ reason: CRYPTO_ERROR_REASONS.unknownWrappingKey }) as Error,
    );
  });

  it.each([
    ['not PEM', () => 'hello'],
    ['a short RSA key', () => pemOf(2048)],
    [
      'a private key',
      () =>
        generateKeyPairSync('rsa', { modulusLength: 4096 })
          .privateKey.export({ type: 'pkcs8', format: 'pem' })
          .toString(),
    ],
  ])('refuses %s as the public key', (_, pem) => {
    expect(() => EscrowPublicKey.fromPem(pem())).toThrowError(
      expect.objectContaining({ reason: CRYPTO_ERROR_REASONS.escrowKeyInvalid }) as Error,
    );
  });

  it('names the key the same way from either half', () => {
    expect(EscrowPublicKey.fromPem(publicPem).id).toBe(privateKey.id);
  });
});

function pemOf(modulusLength: number): string {
  return generateKeyPairSync('rsa', { modulusLength })
    .publicKey.export({ type: 'spki', format: 'pem' })
    .toString();
}
