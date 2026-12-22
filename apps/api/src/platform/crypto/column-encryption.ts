import type { PinoLogger } from 'nestjs-pino';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { CryptoError } from './crypto.errors.js';
import { type FieldBinding, openField, parseEnvelope, sealField } from './field-envelope.js';
import { type PersonDataKeys, wipe } from './person-data-keys.js';

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EncryptInput {
  /** The person whose key seals the value (`person_record.id`). Created on first use. */
  readonly subjectId: string;
  readonly plaintext: Uint8Array;
  /** Table, column and row id the ciphertext will be stored under. The row id must be known before the insert (generate the UUID first). */
  readonly binding: FieldBinding;
}

export interface DecryptInput {
  /** The person the record says the value belongs to. Another person's key or value is refused. */
  readonly subjectId: string;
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
 * key material or ciphertext. Every failure with a crypto reason (malformed envelope, failed
 * authentication, unknown or destroyed key) is logged at `error` and rethrown unchanged.
 */
export class ColumnEncryption {
  constructor(
    private readonly keys: PersonDataKeys,
    private readonly logger: Pick<PinoLogger, 'debug' | 'error'>,
  ) {}

  async encrypt(tx: TenantTransaction, input: EncryptInput): Promise<Uint8Array> {
    let keyId: string | undefined;
    try {
      const key = await this.keys.forSubject(tx, input.subjectId);
      keyId = key.keyId;
      try {
        const envelope = sealField({
          keyId: key.keyId,
          key: key.keyMaterial,
          owner: key,
          plaintext: input.plaintext,
          binding: input.binding,
        });
        this.logger.debug({ operation: 'encrypt', ...input.binding, keyId }, 'Field sealed');
        return envelope;
      } finally {
        wipe(key);
      }
    } catch (error) {
      this.logFailure('encrypt', input.binding, keyId, error);
      throw error;
    }
  }

  async decrypt(tx: TenantTransaction, input: DecryptInput): Promise<Uint8Array> {
    let keyId: string | undefined;
    try {
      const envelope = parseEnvelope(input.envelope);
      keyId = envelope.keyId;
      const key = await this.keys.byKeyId(tx, envelope.keyId, input.subjectId);
      try {
        const plaintext = openField({
          envelope,
          key: key.keyMaterial,
          owner: key,
          binding: input.binding,
        });
        this.logger.debug({ operation: 'decrypt', ...input.binding, keyId }, 'Field opened');
        return plaintext;
      } finally {
        wipe(key);
      }
    } catch (error) {
      this.logFailure('decrypt', input.binding, keyId, error);
      throw error;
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

  /**
   * A malformed, tampered, misplaced or unreadable value, a missing or destroyed key: each is an
   * integrity or erasure signal that needs a look, so it is logged at `error` with identifiers
   * only (operation, table, column, row id, key id, reason), then rethrown by the caller. The
   * key id comes from stored bytes, so it is logged only when it has the shape of one.
   */
  private logFailure(
    operation: 'encrypt' | 'decrypt',
    binding: FieldBinding,
    keyId: string | undefined,
    error: unknown,
  ): void {
    if (!(error instanceof CryptoError)) {
      return;
    }
    this.logger.error(
      {
        operation,
        ...binding,
        ...(keyId !== undefined && UUID_SHAPE.test(keyId) ? { keyId } : {}),
        reason: error.reason,
      },
      'Field encryption failed',
    );
  }
}
