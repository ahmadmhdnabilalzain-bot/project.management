import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { PERSON_DATA_KEY_NAME } from './key-store/key-store.js';
import { ciphertextVersion, type TransitClient } from './key-store/transit-client.js';
import { isKeyRef, type KeyPort, type KeyRef, type WrappedDataKey } from './key-port.js';

/** Signing keys are `pm-sign-<hex of the key reference>`: transit names cannot hold every character. */
export const SIGNING_KEY_PREFIX = 'pm-sign-';

const DATA_KEY_BYTES = 32;

export const wrappingKeyIdOf = (version: number): string =>
  `transit:${PERSON_DATA_KEY_NAME}:v${String(version)}`;

function signingKeyName(keyRef: KeyRef): string {
  if (!isKeyRef(keyRef)) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.invalidKeyRef,
      'A key reference is 1 to 128 lower-case letters, digits, dots, colons, underscores or hyphens.',
    );
  }
  return `${SIGNING_KEY_PREFIX}${Buffer.from(keyRef, 'utf8').toString('hex')}`;
}

/** The production {@link KeyPort}: every key stays in the key store (OpenBao transit). */
export class TransitKeyPort implements KeyPort {
  readonly providerId = 'transit';

  constructor(private readonly client: TransitClient) {}

  async sign(keyRef: KeyRef, message: Uint8Array): Promise<Uint8Array> {
    const name = signingKeyName(keyRef);
    await this.client.createSigningKey(name);
    return new Uint8Array(await this.client.sign(name, message));
  }

  async publicKey(keyRef: KeyRef): Promise<Uint8Array> {
    const name = signingKeyName(keyRef);
    return new Uint8Array(Buffer.from(await this.client.publicKey(name), 'base64'));
  }

  async wrapDataKey(dataKey: Uint8Array, context: string): Promise<WrappedDataKey> {
    if (dataKey.length !== DATA_KEY_BYTES) {
      throw new CryptoError(CRYPTO_ERROR_REASONS.invalidDataKey, 'A data key is 32 bytes.');
    }
    return wrapped(await this.client.encrypt(dataKey, context));
  }

  async unwrapDataKey(stored: WrappedDataKey, context: string): Promise<Uint8Array> {
    const plain = await this.client.decrypt(this.ciphertextOf(stored), context);
    const key = new Uint8Array(plain);
    plain.fill(0);
    if (key.length !== DATA_KEY_BYTES) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.unwrapFailed,
        'The unwrapped key is not 32 bytes.',
      );
    }
    return key;
  }

  async holdsWrappingKey(wrappingKeyId: string): Promise<boolean> {
    const latest = await this.client.checkMasterKey();
    return Array.from({ length: latest }, (_, index) => wrappingKeyIdOf(index + 1)).includes(
      wrappingKeyId,
    );
  }

  async rewrapDataKey(stored: WrappedDataKey, context: string): Promise<WrappedDataKey> {
    const before = this.ciphertextOf(stored);
    // The store authenticates the old ciphertext first, so a tampered key is never "current".
    const after = await this.client.rewrap(before, context);
    return ciphertextVersion(after) === ciphertextVersion(before) ? stored : wrapped(after);
  }

  private ciphertextOf(stored: WrappedDataKey): string {
    const ciphertext = Buffer.from(stored.bytes).toString('utf8');
    if (stored.wrappingKeyId !== wrappingKeyIdOf(ciphertextVersion(ciphertext))) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.unknownWrappingKey,
        `This provider does not hold wrapping key ${stored.wrappingKeyId}.`,
      );
    }
    return ciphertext;
  }
}

function wrapped(ciphertext: string): WrappedDataKey {
  return {
    wrappingKeyId: wrappingKeyIdOf(ciphertextVersion(ciphertext)),
    bytes: new Uint8Array(Buffer.from(ciphertext, 'utf8')),
  };
}
