import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  type SessionKeyProvider,
  SessionKeyUnavailableError,
} from '../ports/session-key-provider.port.js';

const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * `SessionKeyProvider` with a 32-byte key held in process memory (AES-256-GCM).
 * For local development and the demo profile only: the configuration loader refuses
 * it in production (ADR-0011 provider requirement 4). Layout of a wrapped key:
 * `iv (12) || tag (16) || ciphertext`.
 */
export class LocalKeyProvider implements SessionKeyProvider {
  readonly name = 'local';

  constructor(private readonly keyEncryptionKey: Buffer) {
    if (keyEncryptionKey.length !== 32) {
      throw new Error('LocalKeyProvider needs a 32-byte key-encryption key.');
    }
  }

  wrap(dataKey: Buffer, context: string): Promise<Buffer> {
    try {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', this.keyEncryptionKey, iv);
      cipher.setAAD(Buffer.from(context, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(dataKey), cipher.final()]);
      return Promise.resolve(Buffer.concat([iv, cipher.getAuthTag(), ciphertext]));
    } catch (error) {
      return Promise.reject(new SessionKeyUnavailableError({ cause: error }));
    }
  }

  unwrap(wrapped: Buffer, context: string): Promise<Buffer> {
    try {
      if (wrapped.length <= IV_BYTES + TAG_BYTES) {
        throw new Error('wrapped key is too short');
      }
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.keyEncryptionKey,
        wrapped.subarray(0, IV_BYTES),
      );
      decipher.setAAD(Buffer.from(context, 'utf8'));
      decipher.setAuthTag(wrapped.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Promise.resolve(
        Buffer.concat([decipher.update(wrapped.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]),
      );
    } catch (error) {
      return Promise.reject(new SessionKeyUnavailableError({ cause: error }));
    }
  }
}
