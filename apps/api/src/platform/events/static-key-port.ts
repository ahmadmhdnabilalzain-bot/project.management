import { createPrivateKey, createPublicKey, type KeyObject, sign, verify } from 'node:crypto';
import type { EventSigningKeys, EventVerifyKeys } from './key-port.js';

/**
 * Ed25519 keys supplied through configuration (base64 DER: PKCS#8 private, SPKI public), as the
 * platform's secret store mounts them. A KMS adapter replaces the signing side later (ADR-0012);
 * the port stays. Keys are read once, so a bad one stops start-up, and are never printed.
 */
function readKey(variable: string, read: () => KeyObject): KeyObject {
  let key: KeyObject;
  try {
    key = read();
  } catch {
    // The crypto error is dropped on purpose: it can describe the key material.
    throw new Error(`${variable} is not a readable base64 DER key.`);
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`${variable} must hold an Ed25519 key.`);
  }
  return key;
}

export class StaticSigningKeys implements EventSigningKeys {
  private readonly keyId: string;
  private readonly key: KeyObject;

  constructor({ keyId, privateKey }: { readonly keyId: string; readonly privateKey: string }) {
    this.keyId = keyId;
    this.key = readKey('EVENTS_SIGNING_PRIVATE_KEY', () =>
      createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' }),
    );
  }

  activeKeyId(): Promise<string> {
    return Promise.resolve(this.keyId);
  }

  sign(keyId: string, message: Uint8Array): Promise<Uint8Array> {
    return keyId === this.keyId
      ? Promise.resolve(sign(null, message, this.key))
      : Promise.reject(new Error('unknown signing key id'));
  }
}

/** Holds every id still accepted; an id leaves the configuration when it retires. */
export class StaticVerifyKeys implements EventVerifyKeys {
  private readonly keys: ReadonlyMap<string, KeyObject>;

  constructor(entries: readonly { readonly keyId: string; readonly publicKey: string }[]) {
    this.keys = new Map(
      entries.map(({ keyId, publicKey }) => [
        keyId,
        readKey('EVENTS_VERIFY_PUBLIC_KEYS', () =>
          createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }),
        ),
      ]),
    );
  }

  verify(keyId: string, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
    const key = this.keys.get(keyId);
    return Promise.resolve(key !== undefined && verify(null, message, key, signature));
  }
}
