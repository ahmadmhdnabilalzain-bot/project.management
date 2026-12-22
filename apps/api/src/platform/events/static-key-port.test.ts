import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { StaticSigningKeys, StaticVerifyKeys } from './static-key-port.js';

const keyPair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
    publicKeyEncoding: { type: 'spki', format: 'der' },
  });
  return { privateKey: privateKey.toString('base64'), publicKey: publicKey.toString('base64') };
};

const message = Buffer.from('envelope');

describe('configured event keys', () => {
  it('verifies what the matching private key signed', async () => {
    const pair = keyPair();
    const signing = new StaticSigningKeys({ keyId: 'k1', privateKey: pair.privateKey });
    const verifying = new StaticVerifyKeys([{ keyId: 'k1', publicKey: pair.publicKey }]);

    const signature = await signing.sign(await signing.activeKeyId(), message);

    await expect(verifying.verify('k1', message, signature)).resolves.toBe(true);
  });

  it('refuses another key, an unknown key id and a changed message', async () => {
    const pair = keyPair();
    const signing = new StaticSigningKeys({ keyId: 'k1', privateKey: pair.privateKey });
    const signature = await signing.sign('k1', message);
    const other = new StaticVerifyKeys([{ keyId: 'k1', publicKey: keyPair().publicKey }]);
    const right = new StaticVerifyKeys([{ keyId: 'k1', publicKey: pair.publicKey }]);

    await expect(other.verify('k1', message, signature)).resolves.toBe(false);
    await expect(right.verify('k9', message, signature)).resolves.toBe(false);
    await expect(right.verify('k1', Buffer.from('other'), signature)).resolves.toBe(false);
    await expect(signing.sign('k9', message)).rejects.toThrow(/key id/);
  });

  it('fails at start-up on a key that is not Ed25519, without printing it', () => {
    const rsa = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'der' },
      publicKeyEncoding: { type: 'spki', format: 'der' },
    });
    const privateKey = rsa.privateKey.toString('base64');

    expect(() => new StaticSigningKeys({ keyId: 'k1', privateKey })).toThrow(/Ed25519/);
    expect(() => new StaticSigningKeys({ keyId: 'k1', privateKey: 'bm9wZQ==' })).toThrow(
      /EVENTS_SIGNING_PRIVATE_KEY/,
    );
    expect(() => new StaticVerifyKeys([{ keyId: 'k1', publicKey: 'bm9wZQ==' }])).toThrow(
      /EVENTS_VERIFY_PUBLIC_KEYS/,
    );
  });
});
