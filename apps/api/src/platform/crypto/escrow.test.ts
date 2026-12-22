import { inspect } from 'node:util';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { CRYPTO_ERROR_REASONS } from './crypto.errors.js';
import { EscrowPrivateKey, EscrowSealer, generateEscrowKeys, loadEscrowSealer } from './escrow.js';

let sealerFile: string;
let sealer: EscrowSealer;
let privateKey: EscrowPrivateKey;
beforeAll(() => {
  const keys = generateEscrowKeys();
  sealerFile = keys.sealerFile;
  sealer = EscrowSealer.parse(keys.sealerFile);
  privateKey = EscrowPrivateKey.fromSecret(keys.secret);
});

const dataKey = randomBytes(32);
const unwrapFailed = { reason: CRYPTO_ERROR_REASONS.unwrapFailed };
const tagLine = () => sealerFile.split('\n').find((line) => line.startsWith('tag-key:')) ?? '';

describe('escrow copies', () => {
  it('opens with the private half and the same context', () => {
    const copy = sealer.wrap(dataKey, 'context-a');
    expect(copy.escrowKeyId).toBe(privateKey.id);
    expect(privateKey.unwrap(copy, 'context-a')).toEqual(dataKey);
  });

  it('does not open for another row', () => {
    const copy = sealer.wrap(dataKey, 'context-a');
    expect(() => privateKey.unwrap(copy, 'context-b')).toThrow(
      expect.objectContaining(unwrapFailed) as Error,
    );
  });

  it('refuses a copy made with the public key alone', () => {
    const publicPem = sealerFile.replace(tagLine(), '');
    const forger = EscrowSealer.parse(`${publicPem}tag-key:${randomBytes(32).toString('base64')}`);
    const forged = forger.wrap(randomBytes(32), 'context-a');
    expect(() => privateKey.unwrap(forged, 'context-a')).toThrow(
      expect.objectContaining(unwrapFailed) as Error,
    );
  });

  it('refuses a changed copy', () => {
    const copy = sealer.wrap(dataKey, 'context-a');
    const bytes = Uint8Array.from(copy.bytes);
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    expect(() => privateKey.unwrap({ ...copy, bytes }, 'context-a')).toThrow(
      expect.objectContaining(unwrapFailed) as Error,
    );
  });

  it('refuses a key of another length', () => {
    const copy = sealer.wrap(randomBytes(16), 'context-a');
    expect(() => privateKey.unwrap(copy, 'context-a')).toThrow(
      expect.objectContaining(unwrapFailed) as Error,
    );
  });

  it('says so when the copy was made for another escrow key', () => {
    const copy = { ...sealer.wrap(dataKey, 'context-a'), escrowKeyId: 'escrow-sha256:other' };
    expect(() => privateKey.unwrap(copy, 'context-a')).toThrow(
      expect.objectContaining({ reason: CRYPTO_ERROR_REASONS.unknownWrappingKey }) as Error,
    );
  });

  it('stops the start on a key file that is not there, and does without one when none is set', () => {
    expect(() => loadEscrowSealer('/no/such/file')).toThrow(
      expect.objectContaining({ reason: CRYPTO_ERROR_REASONS.escrowKeyInvalid }) as Error,
    );
    expect(loadEscrowSealer(null)).toBeNull();
  });

  it.each([
    ['not a key', () => 'hello'],
    ['no tag key', () => sealerFile.replace(tagLine(), '')],
    ['a short RSA key', () => `${pemOf(2048, 'public')}${tagLine()}`],
    ['a private key', () => `${pemOf(4096, 'private')}${tagLine()}`],
  ])('refuses a file with %s', (_, file) => {
    expect(() => EscrowSealer.parse(file())).toThrow(
      expect.objectContaining({ reason: CRYPTO_ERROR_REASONS.escrowKeyInvalid }) as Error,
    );
  });
});

function pemOf(modulusLength: number, half: 'public' | 'private'): string {
  const pair = generateKeyPairSync('rsa', {
    modulusLength,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return half === 'public' ? pair.publicKey : pair.privateKey;
}

describe('the error for an unreadable escrow key file', () => {
  it('names the setting and never the path, in the message or a cause', () => {
    const file = '/no/such/directory/operator-name.key';
    let failure: unknown;
    try {
      loadEscrowSealer(file);
    } catch (error) {
      failure = error;
    }

    expect(failure).toMatchObject({
      message: 'CRYPTO_ESCROW_KEY_FILE: the escrow key file cannot be read (ENOENT)',
    });
    expect(failure).not.toHaveProperty('cause');
    expect(inspect(failure, { depth: null })).not.toContain('operator-name');
  });
});
