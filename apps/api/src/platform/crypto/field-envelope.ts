import { randomBytes as nodeRandomBytes } from 'node:crypto';
import {
  aesGcmOpen,
  aesGcmSeal,
  AES_KEY_BYTES,
  GCM_NONCE_BYTES,
  GCM_TAG_BYTES,
} from './aes-gcm.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { encodeLengthPrefixed } from './length-prefixed.js';

/**
 * The versioned field envelope: how one sensitive value is stored in a `bytea` column.
 *
 * ```
 * byte 0        version (1)
 * byte 1        key id length N (1..255)
 * bytes 2..     key id, UTF-8 (N bytes): which data key sealed this value
 * next 12       nonce, random per value (96 bits)
 * next ...      ciphertext (same length as the plaintext)
 * last 16       GCM tag
 * ```
 *
 * AES-256-GCM. The associated data binds the value to its owner and place: version, key id,
 * tenant, person, table, column and row id. A ciphertext copied to another row, column or table,
 * read for another person or tenant, or carrying a changed header, fails authentication, and decryption throws {@link CryptoError}
 * (`ENVELOPE_AUTHENTICATION_FAILED`). It never returns wrong data and never falls back.
 *
 * Pure functions: no I/O, no key lookup. The data key is passed in; `ColumnEncryption` finds it.
 */

export const ENVELOPE_VERSION = 1;

/** A field value is a few kilobytes at most (a number, a name, a note). The cap bounds memory and abuse (Standards §11). */
export const MAX_PLAINTEXT_BYTES = 65_536;

const MAX_KEY_ID_BYTES = 255;
const AAD_DOMAIN = 'pm.field-envelope.v1';

/** Where a value lives. Table and column are database identifiers; the row id is the row's primary key as text. */
export interface FieldBinding {
  readonly table: string;
  readonly column: string;
  readonly rowId: string;
}

/** Whose value it is: bound with the place, so a value cannot pass as another person's or tenant's. */
export interface FieldOwner {
  readonly tenantId: string;
  readonly subjectId: string;
}

export interface ParsedEnvelope {
  readonly version: number;
  readonly keyId: string;
  readonly nonce: Uint8Array;
  readonly ciphertext: Uint8Array;
  readonly tag: Uint8Array;
}

const IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/;
const ROW_ID = /^[A-Za-z0-9._:-]{1,128}$/;

function assertBinding(binding: FieldBinding): void {
  if (
    !IDENTIFIER.test(binding.table) ||
    !IDENTIFIER.test(binding.column) ||
    !ROW_ID.test(binding.rowId)
  ) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.invalidBinding,
      'A field binding needs a table and column name and a row id of safe characters.',
    );
  }
}

function associatedData(
  version: number,
  keyId: string,
  owner: FieldOwner,
  binding: FieldBinding,
): Uint8Array {
  return encodeLengthPrefixed([
    AAD_DOMAIN,
    String(version),
    keyId,
    owner.tenantId.toLowerCase(),
    owner.subjectId.toLowerCase(),
    binding.table,
    binding.column,
    binding.rowId,
  ]);
}

export interface SealFieldInput {
  readonly keyId: string;
  /** The 32-byte data key. */
  readonly key: Uint8Array;
  readonly plaintext: Uint8Array;
  readonly owner: FieldOwner;
  readonly binding: FieldBinding;
  /** Injected so tests are deterministic. Production uses the platform CSPRNG. */
  readonly randomBytes?: (size: number) => Uint8Array;
}

export function sealField(input: SealFieldInput): Uint8Array {
  const { keyId, key, plaintext, owner, binding, randomBytes = nodeRandomBytes } = input;
  assertBinding(binding);
  if (key.length !== AES_KEY_BYTES) {
    throw new CryptoError(CRYPTO_ERROR_REASONS.invalidDataKey, 'A data key is 32 bytes.');
  }
  const keyIdBytes = new TextEncoder().encode(keyId);
  if (keyIdBytes.length < 1 || keyIdBytes.length > MAX_KEY_ID_BYTES) {
    throw new CryptoError(CRYPTO_ERROR_REASONS.invalidDataKey, 'A data key id is 1 to 255 bytes.');
  }
  if (plaintext.length > MAX_PLAINTEXT_BYTES) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.plaintextTooLarge,
      `A field value is at most ${String(MAX_PLAINTEXT_BYTES)} bytes.`,
    );
  }
  const nonce = randomBytes(GCM_NONCE_BYTES);
  const { ciphertext, tag } = aesGcmSeal(
    key,
    nonce,
    plaintext,
    associatedData(ENVELOPE_VERSION, keyId, owner, binding),
  );
  const out = new Uint8Array(2 + keyIdBytes.length + nonce.length + ciphertext.length + tag.length);
  let offset = 0;
  out[offset++] = ENVELOPE_VERSION;
  out[offset++] = keyIdBytes.length;
  for (const part of [keyIdBytes, nonce, ciphertext, tag]) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Splits stored bytes into the envelope's fields. Structure only: authenticity is checked by {@link openField}. */
export function parseEnvelope(bytes: Uint8Array): ParsedEnvelope {
  const malformed = (why: string): CryptoError =>
    new CryptoError(
      CRYPTO_ERROR_REASONS.envelopeMalformed,
      `The field envelope is malformed: ${why}.`,
    );
  if (bytes.length < 2) {
    throw malformed('too short');
  }
  const version = bytes[0] ?? 0;
  if (version !== ENVELOPE_VERSION) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.envelopeUnsupportedVersion,
      `The field envelope version ${String(version)} is not supported.`,
    );
  }
  const keyIdLength = bytes[1] ?? 0;
  const keyIdEnd = 2 + keyIdLength;
  const ciphertextStart = keyIdEnd + GCM_NONCE_BYTES;
  if (keyIdLength === 0 || bytes.length < ciphertextStart + GCM_TAG_BYTES) {
    throw malformed('truncated');
  }
  if (bytes.length - GCM_TAG_BYTES - ciphertextStart > MAX_PLAINTEXT_BYTES) {
    throw malformed('too long');
  }
  let keyId: string;
  try {
    keyId = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(2, keyIdEnd));
  } catch (error) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.envelopeMalformed,
      'The field envelope is malformed: the key id is not text.',
      { cause: error },
    );
  }
  return {
    version,
    keyId,
    nonce: bytes.subarray(keyIdEnd, ciphertextStart),
    ciphertext: bytes.subarray(ciphertextStart, bytes.length - GCM_TAG_BYTES),
    tag: bytes.subarray(bytes.length - GCM_TAG_BYTES),
  };
}

export interface OpenFieldInput {
  readonly envelope: ParsedEnvelope;
  readonly key: Uint8Array;
  readonly owner: FieldOwner;
  readonly binding: FieldBinding;
}

/** Decrypts one value, or throws `ENVELOPE_AUTHENTICATION_FAILED` on any mismatch. */
export function openField({ envelope, key, owner, binding }: OpenFieldInput): Uint8Array {
  assertBinding(binding);
  try {
    return aesGcmOpen(
      key,
      envelope.nonce,
      { ciphertext: envelope.ciphertext, tag: envelope.tag },
      associatedData(envelope.version, envelope.keyId, owner, binding),
    );
  } catch (error) {
    // Identifiers only: never the bytes, the key or the plaintext (Standards §5).
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      `A field value failed authentication (${binding.table}.${binding.column}, key ${envelope.keyId}).`,
      { cause: error },
    );
  }
}
