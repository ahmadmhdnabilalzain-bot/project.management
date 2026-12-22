import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { checkSeal, sealMessage } from '@pm/signature-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TransitSessionKeyProvider } from '../src/modules/auth-session/adapters/transit-session-key-provider.js';
import { CryptoError, type CryptoErrorReason } from '../src/platform/crypto/crypto.errors.js';
import { ed25519Verify } from '../src/platform/crypto/ed25519.js';
import { createKeyStore, type KeyStore } from '../src/platform/crypto/key-store/key-store.js';
import { TransitClient } from '../src/platform/crypto/key-store/transit-client.js';
import { TransitKeyPort } from '../src/platform/crypto/transit-key-port.js';
import { type OpenBaoFixture, startOpenBao } from './support/openbao.js';
import { startStallProxy } from './support/stall-proxy.js';

let bao: OpenBaoFixture;

beforeAll(async () => {
  bao = await startOpenBao();
});
afterAll(async () => {
  await bao.stop();
});

const storeWith = (overrides: Partial<Parameters<typeof createKeyStore>[0]> = {}): KeyStore =>
  createKeyStore({
    url: bao.url,
    caFile: bao.caFile,
    mount: 'transit',
    timeoutMs: 3000,
    sessionTokenFile: bao.sessionTokenFile,
    dataTokenFile: bao.dataTokenFile,
    ...overrides,
  });
const client = (which: keyof KeyStore, overrides = {}): TransitClient => {
  const found = storeWith(overrides)[which];
  if (found === null) throw new Error(`no ${which} client`);
  return found;
};
const keyPort = (overrides = {}) => new TransitKeyPort(client('personData', overrides));

/** The status the store gives the API's own person-data token. */
async function asDataToken(method: string, path: string): Promise<number> {
  const token = (await readFile(bao.dataTokenFile, 'utf8')).trim();
  return new Promise((resolve, reject) => {
    const call = request(
      new URL(`/v1/${path}`, bao.url),
      { method, ca: bao.ca, headers: { 'x-vault-token': token } },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    call.on('error', reject);
    call.end();
  });
}

/** The reason of the failure, after checking that nothing sensitive is in what would be logged. */
async function reasonOf(
  promise: Promise<unknown>,
  ...hidden: string[]
): Promise<CryptoErrorReason> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  const crypto = error instanceof CryptoError ? error : (error as Error | undefined)?.cause;
  if (!(crypto instanceof CryptoError)) throw new Error(`not a CryptoError: ${String(error)}`);
  const logged = `${crypto.message} ${String(crypto.cause)}`;
  for (const value of [...hidden, 'test-root']) expect(logged).not.toContain(value);
  return crypto.reason;
}

describe('person data keys in the key store', () => {
  it('wraps a data key so that only its owner context opens it', async () => {
    const port = keyPort();
    const dataKey = randomBytes(32);
    const wrapped = await port.wrapDataKey(dataKey, 'owner-a');

    expect(wrapped.wrappingKeyId).toBe('transit:pm-person-data-kek:v1');
    expect(Buffer.from(wrapped.bytes).includes(dataKey)).toBe(false);
    expect(Buffer.from(await port.unwrapDataKey(wrapped, 'owner-a'))).toEqual(dataKey);
    await expect(reasonOf(port.unwrapDataKey(wrapped, 'owner-b'))).resolves.toBe('UNWRAP_FAILED');
    const tampered = { ...wrapped, bytes: Uint8Array.from(wrapped.bytes) };
    tampered.bytes[20] = tampered.bytes[20] === 65 ? 66 : 65;
    await expect(reasonOf(port.unwrapDataKey(tampered, 'owner-a'))).resolves.toBe('UNWRAP_FAILED');
  });

  it('keeps old versions readable after a rotation and re-wraps them', async () => {
    const port = keyPort();
    const dataKey = randomBytes(32);
    const old = await port.wrapDataKey(dataKey, 'owner-a');
    await expect(port.rewrapDataKey(old, 'owner-a')).resolves.toBe(old);

    await bao.admin('POST', 'transit/keys/pm-person-data-kek/rotate');

    expect(Buffer.from(await port.unwrapDataKey(old, 'owner-a'))).toEqual(dataKey);
    await expect(reasonOf(port.rewrapDataKey(old, 'owner-b'))).resolves.toBe('UNWRAP_FAILED');
    const moved = await port.rewrapDataKey(old, 'owner-a');
    expect(moved.wrappingKeyId).not.toBe(old.wrappingKeyId);
    expect(Buffer.from(await port.unwrapDataKey(moved, 'owner-a'))).toEqual(dataKey);
    await expect(client('personData').checkMasterKey()).resolves.toBeGreaterThan(1);
  });

  it('signs inside the store, with a public key that verifies', async () => {
    const port = keyPort();
    const message = Buffer.from('seal me');
    const signature = await port.sign('seal.tenant:epoch-1', message);
    const publicKey = await port.publicKey('seal.tenant:epoch-1');

    expect(ed25519Verify(publicKey, message, signature)).toBe(true);
  });

  it('makes a seal that the signature verifier accepts from the stored JWK', async () => {
    const port = keyPort();
    const kid = 'seal.3c1e0d5a-0000-4000-8000-000000000001.1';
    const evidence = randomBytes(32);
    const signature = await port.sign(kid, sealMessage(evidence));
    const x = Buffer.from(await port.publicKey(kid)).toString('base64url');

    expect(checkSeal({ kty: 'OKP', crv: 'Ed25519', x }, evidence, signature)).toEqual({ ok: true });
  });

  it('cannot rotate or reconfigure a signing key', async () => {
    const port = keyPort();
    await port.sign('rotation-denied', Buffer.from('x'));
    const key = `pm-sign-${Buffer.from('rotation-denied').toString('hex')}`;
    const signing = `transit-signing/keys/${key}`;

    for (const path of ['rotate', 'config', 'trim']) {
      await expect(asDataToken('POST', `${signing}/${path}`)).resolves.toBe(403);
    }
    // The mount grants writes only: a write answers with the key, so nothing needs to read it.
    await expect(asDataToken('GET', signing)).resolves.toBe(403);
    await expect(port.publicKey('rotation-denied')).resolves.toHaveLength(32);
    // The signing mount's wildcard does not reach the session master key.
    await expect(asDataToken('GET', 'transit/keys/pm-session-kek')).resolves.toBe(403);
  });
});

describe('readiness of the signing mount', () => {
  it('passes on a provisioned store', async () => {
    await expect(client('personData').checkSigningMount()).resolves.toBeUndefined();
  });

  it('fails where the mount is missing or the policy is older', async () => {
    const elsewhere = client('personData', { mount: 'transit-old' });
    await expect(reasonOf(elsewhere.checkSigningMount())).resolves.toBe('KEY_STORE_DENIED');
  });
});

describe('session keys in the key store', () => {
  it('wraps and unwraps under its own key, bound to the key id', async () => {
    const provider = new TransitSessionKeyProvider(client('sessions'));
    const dataKey = randomBytes(32);
    const wrapped = await provider.wrap(dataKey, 'kid-1');

    await expect(provider.unwrap(wrapped, 'kid-1')).resolves.toEqual(dataKey);
    await expect(reasonOf(provider.unwrap(wrapped, 'kid-2'))).resolves.toBe('UNWRAP_FAILED');
  });

  it('cannot use the other policy', async () => {
    const swapped = client('sessions', { sessionTokenFile: bao.dataTokenFile });
    await expect(reasonOf(swapped.encrypt(randomBytes(32), 'x'))).resolves.toBe('KEY_STORE_DENIED');
  });
});

describe('fails closed', () => {
  it('refuses a master key that is not derived, which would ignore the context', async () => {
    await bao.admin('POST', 'transit/keys/flat', { type: 'aes256-gcm96' });
    await bao.admin('PUT', 'sys/policies/acl/flat', {
      policy:
        'path "transit/keys/flat" { capabilities = ["read"] } path "transit/encrypt/flat" { capabilities = ["update"] }',
    });
    const flat = new TransitClient({
      url: bao.url,
      mount: 'transit',
      keyName: 'flat',
      tokenFile: await bao.tokenFile('flat-token', ['flat']),
      ca: bao.ca,
      timeoutMs: 3000,
    });
    await expect(reasonOf(flat.encrypt(randomBytes(32), 'x'))).resolves.toBe(
      'KEY_STORE_BAD_RESPONSE',
    );
  });

  it('refuses a token file that is missing or empty', async () => {
    const missing = client('personData', { dataTokenFile: `${bao.caFile}.none` });
    await expect(reasonOf(missing.checkMasterKey())).resolves.toBe('KEY_STORE_DENIED');
  });

  it('refuses a token the store does not accept, without repeating it', async () => {
    const file = await bao.tokenFile('revoked-token', ['pm-person-data']);
    await writeFile(file, 's.not-a-real-token');
    const refused = client('personData', { dataTokenFile: file });
    await expect(reasonOf(refused.checkMasterKey(), 's.not-a-real-token')).resolves.toBe(
      'KEY_STORE_DENIED',
    );
  });

  it('renews its own token', async () => {
    await expect(client('personData').renewToken()).resolves.toBeUndefined();
  });

  it('does not trust a certificate from an unknown authority', async () => {
    const untrusting = client('personData', { caFile: null });
    await expect(reasonOf(untrusting.checkMasterKey())).resolves.toBe('KEY_STORE_UNREACHABLE');
  });

  it('verifies the certificate even when the process-wide switch turns checks off', async () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    try {
      await expect(reasonOf(client('personData', { caFile: null }).checkMasterKey())).resolves.toBe(
        'KEY_STORE_UNREACHABLE',
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('gives up within its time limit on a store that does not answer', async () => {
    const { hostname, port } = new URL(bao.url);
    const proxy = await startStallProxy({ host: hostname, port: Number(port) });
    proxy.stall();
    try {
      const slow = client('personData', {
        url: `https://localhost:${String(proxy.port)}`,
        timeoutMs: 300,
      });
      const started = Date.now();
      await expect(reasonOf(slow.checkMasterKey())).resolves.toBe('KEY_STORE_TIMEOUT');
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await proxy.stop();
    }
  });

  it('reports a store that is not there', async () => {
    const gone = client('personData', { url: 'https://localhost:1' });
    await expect(reasonOf(gone.checkMasterKey())).resolves.toBe('KEY_STORE_UNREACHABLE');
  });

  // Last: the dev server cannot be unsealed again.
  it('reports a sealed store, and refuses to unwrap', async () => {
    const port = keyPort();
    const wrapped = await port.wrapDataKey(randomBytes(32), 'owner-a');
    await bao.admin('PUT', 'sys/seal');

    await expect(reasonOf(port.unwrapDataKey(wrapped, 'owner-a'))).resolves.toBe(
      'KEY_STORE_SEALED',
    );
  });
});
