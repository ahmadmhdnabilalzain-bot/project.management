import type { PinoLogger } from 'nestjs-pino';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { CryptoError } from './crypto.errors.js';
import { type FieldBinding, openField, parseEnvelope, sealField } from './field-envelope.js';
import { type PersonDataKeys, wipe } from './person-data-keys.js';

export interface EncryptInput {
  /** The person whose key seals the value (`person_record.id`). Created on first use. */
  readonly subjectId: string;
  readonly plaintext: Uint8Array;
  /** Table, column and row id the ciphertext will be stored under. The row id must be known before the insert (generate the UUID first). */
  readonly binding: FieldBinding;
}

export interface DecryptInput {
  /** The stored `bytea`. */
  readonly envelope: Uint8Array;
  /** Where the ciphertext was read from. A different place fails authentication. */
  readonly binding: FieldBinding;
}

/**
 * Column encryption for S3 and S4 fields: seals a value into a versioned envelope under the
 * person's data key, and opens it again. The value is bound to its table, column and row, so it
 * cannot be moved, and every mismatch throws (see `field-envelope.ts`). Callers authorise first
 * (policy check on the record, reveal reason, audit) and call this only to produce or read the
 * stored form; this service decides nothing about who may read.
 *
 * Logs carry identifiers only: operation, table, column, row id and key id. Never plaintext,
 * key material or ciphertext. A failed authentication is logged at `error` (an integrity
 * fault: a tampered or misplaced value) and rethrown unchanged.
 */
export class ColumnEncryption {
  constructor(
    private readonly keys: PersonDataKeys,
    private readonly logger: Pick<PinoLogger, 'debug' | 'error'>,
  ) {}

  async encrypt(tx: TenantTransaction, input: EncryptInput): Promise<Uint8Array> {
    const key = await this.keys.forSubject(tx, input.subjectId);
    try {
      const envelope = sealField({
        keyId: key.keyId,
        key: key.material,
        plaintext: input.plaintext,
        binding: input.binding,
      });
      this.logger.debug(
        { operation: 'encrypt', ...input.binding, keyId: key.keyId },
        'Field sealed',
      );
      return envelope;
    } finally {
      wipe(key);
    }
  }

  async decrypt(tx: TenantTransaction, input: DecryptInput): Promise<Uint8Array> {
    const envelope = parseEnvelope(input.envelope);
    const key = await this.keys.byKeyId(tx, envelope.keyId);
    try {
      const plaintext = openField({ envelope, key: key.material, binding: input.binding });
      this.logger.debug(
        { operation: 'decrypt', ...input.binding, keyId: key.keyId },
        'Field opened',
      );
      return plaintext;
    } catch (error) {
      if (error instanceof CryptoError) {
        this.logger.error(
          { operation: 'decrypt', ...input.binding, keyId: key.keyId, reason: error.reason },
          'Field decryption failed',
        );
      }
      throw error;
    } finally {
      wipe(key);
    }
  }

  async encryptText(
    tx: TenantTransaction,
    input: Omit<EncryptInput, 'plaintext'> & { readonly text: string },
  ): Promise<Uint8Array> {
    const { text, ...rest } = input;
    const plaintext = new TextEncoder().encode(text);
    try {
      return await this.encrypt(tx, { ...rest, plaintext });
    } finally {
      plaintext.fill(0);
    }
  }

  async decryptText(tx: TenantTransaction, input: DecryptInput): Promise<string> {
    const plaintext = await this.decrypt(tx, input);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
    } finally {
      plaintext.fill(0);
    }
  }
}
