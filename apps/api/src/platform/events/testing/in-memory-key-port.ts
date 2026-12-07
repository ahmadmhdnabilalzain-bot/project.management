import { generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import type { EventSigningKeys, EventVerifyKeys } from '../key-port.js';

interface KeyPair {
  readonly publicKey: KeyObject;
  readonly privateKey: KeyObject;
}

/**
 * Ed25519 keys held in process memory. FOR TESTS ONLY: production custody goes
 * through a real key-management adapter (ADR-0013 D3, T-35). Not exported from the
 * platform's public entry point.
 */
export class InMemoryEventKeys implements EventSigningKeys, EventVerifyKeys {
  private readonly pairs = new Map<string, KeyPair>();
  private readonly retired = new Set<string>();
  private active: string | undefined;

  /** Creates a key pair under `keyId` and makes it the signing key. */
  rotateTo(keyId: string): void {
    this.pairs.set(keyId, generateKeyPairSync('ed25519'));
    this.active = keyId;
  }

  retire(keyId: string): void {
    this.retired.add(keyId);
  }

  /** A verify-only view, as a worker would hold: it cannot sign. */
  verifyOnly(): EventVerifyKeys {
    return { verify: (keyId, message, signature) => this.verify(keyId, message, signature) };
  }

  activeKeyId(): Promise<string> {
    return this.active === undefined
      ? Promise.reject(new Error('no signing key'))
      : Promise.resolve(this.active);
  }

  sign(keyId: string, message: Uint8Array): Promise<Uint8Array> {
    const pair = this.pairs.get(keyId);
    return pair === undefined
      ? Promise.reject(new Error('unknown key id'))
      : Promise.resolve(sign(null, message, pair.privateKey));
  }

  verify(keyId: string, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
    const pair = this.pairs.get(keyId);
    if (pair === undefined || this.retired.has(keyId)) {
      return Promise.resolve(false);
    }
    return Promise.resolve(verify(null, message, pair.publicKey, signature));
  }
}
