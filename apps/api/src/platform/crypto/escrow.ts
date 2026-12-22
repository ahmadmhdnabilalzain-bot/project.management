import {
  constants,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';

/**
 * The escrow copy of a data key (ADR-0019 D5.2): wrapped to a public key whose private half is
 * offline, split among custodians. It is what makes a lost key store a restore and not a loss.
 *
 * A copy is RSA-OAEP (SHA-256, the row's context as label) followed by an HMAC over the context,
 * the escrow key id and the ciphertext. Anyone can encrypt to a public key, so without the tag a
 * writer of the database could plant a key of their choosing to be "recovered" later. The tag key
 * is made at the ceremony, lives beside the public key on the server and inside the shares, and is
 * never in the database.
 */
export const ESCROW_MODULUS_BITS = 4096;
export const ESCROW_TAG_KEY_BYTES = 32;
const TAG_BYTES = 32;
const DATA_KEY_BYTES = 32;
const TAG_LINE = 'tag-key:';

export interface EscrowCopy {
  /** Which escrow key made the copy: a fingerprint of its public half. Safe to log. */
  readonly escrowKeyId: string;
  readonly bytes: Uint8Array;
}

const oaep = (context: string) => ({
  padding: constants.RSA_PKCS1_OAEP_PADDING,
  oaepHash: 'sha256',
  oaepLabel: Buffer.from(context, 'utf8'),
});

const tagOf = (tagKey: Uint8Array, context: string, escrowKeyId: string, body: Uint8Array) =>
  createHmac('sha256', tagKey)
    // Lengths first, so that no two different triples give the same input.
    .update(`${String(context.length)}:${context}${String(escrowKeyId.length)}:${escrowKeyId}`)
    .update(body)
    .digest();

function hasValidTag(tagKey: Uint8Array, context: string, copy: EscrowCopy): boolean {
  const tag = copy.bytes.subarray(-TAG_BYTES);
  const expected = tagOf(tagKey, context, copy.escrowKeyId, copy.bytes.subarray(0, -TAG_BYTES));
  return tag.length === TAG_BYTES && timingSafeEqual(tag, expected);
}

const invalidKey = (cause?: unknown): CryptoError =>
  new CryptoError(
    CRYPTO_ERROR_REASONS.escrowKeyInvalid,
    `The escrow key must be an RSA key of ${String(ESCROW_MODULUS_BITS)} bits with its tag key, as the ceremony writes it.`,
    cause === undefined ? undefined : { cause },
  );

const refusedCopy = (cause?: unknown): CryptoError =>
  new CryptoError(
    CRYPTO_ERROR_REASONS.unwrapFailed,
    'The escrow copy does not open: it was changed, moved or not made by this installation.',
    cause === undefined ? undefined : { cause },
  );

function checked(key: KeyObject): KeyObject {
  if (
    key.asymmetricKeyType !== 'rsa' ||
    key.asymmetricKeyDetails?.modulusLength !== ESCROW_MODULUS_BITS
  ) {
    throw invalidKey();
  }
  return key;
}

function fingerprint(publicKey: KeyObject): string {
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return `escrow-sha256:${createHash('sha256').update(der).digest('hex').slice(0, 32)}`;
}

/** What a running installation holds: it can make copies and cannot open any. */
export class EscrowSealer {
  private constructor(
    private readonly key: KeyObject,
    private readonly tagKey: Buffer,
    readonly id: string,
  ) {}

  /** The escrow key file: the public key in PEM form, then one `tag-key:` line. */
  static parse(file: string): EscrowSealer {
    // A private key would also parse as a public one, and must never be on a running server.
    if (file.includes('PRIVATE KEY')) throw invalidKey();
    const lines = file.split('\n');
    const tagLine = lines.find((line) => line.startsWith(TAG_LINE));
    const tagKey = Buffer.from(tagLine?.slice(TAG_LINE.length).trim() ?? '', 'base64');
    if (tagKey.length !== ESCROW_TAG_KEY_BYTES) throw invalidKey();
    let key: KeyObject;
    try {
      key = createPublicKey(lines.filter((line) => line !== tagLine).join('\n'));
    } catch (error) {
      throw invalidKey(error);
    }
    return new EscrowSealer(checked(key), tagKey, fingerprint(key));
  }

  wrap(dataKey: Uint8Array, context: string): EscrowCopy {
    const body = publicEncrypt({ key: this.key, ...oaep(context) }, dataKey);
    const tag = tagOf(this.tagKey, context, this.id, body);
    return { escrowKeyId: this.id, bytes: new Uint8Array(Buffer.concat([body, tag])) };
  }

  /** Whether a stored copy is intact and was made by this key for this context. */
  verifies(copy: EscrowCopy, context: string): boolean {
    return copy.escrowKeyId === this.id && hasValidTag(this.tagKey, context, copy);
  }
}

/** The private half, only ever rebuilt from the custodians' shares for a recovery or a drill. */
export class EscrowPrivateKey {
  private constructor(
    private readonly key: KeyObject,
    private readonly tagKey: Buffer,
    readonly id: string,
  ) {}

  /** The secret the shares carry: the tag key, then the private key in PKCS#8 DER. */
  static fromSecret(secret: Uint8Array): EscrowPrivateKey {
    const tagKey = Buffer.from(secret.subarray(0, ESCROW_TAG_KEY_BYTES));
    const der = Buffer.from(secret.subarray(ESCROW_TAG_KEY_BYTES));
    let key: KeyObject;
    try {
      key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    } catch (error) {
      throw invalidKey(error);
    } finally {
      der.fill(0);
    }
    return new EscrowPrivateKey(checked(key), tagKey, fingerprint(createPublicKey(key)));
  }

  unwrap(copy: EscrowCopy, context: string): Buffer {
    if (copy.escrowKeyId !== this.id) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.unknownWrappingKey,
        `This escrow copy was made for ${copy.escrowKeyId}, not for ${this.id}.`,
      );
    }
    if (!hasValidTag(this.tagKey, context, copy)) {
      throw refusedCopy();
    }
    const body = copy.bytes.subarray(0, -TAG_BYTES);
    let dataKey: Buffer;
    try {
      dataKey = privateDecrypt({ key: this.key, ...oaep(context) }, body);
    } catch (error) {
      throw refusedCopy(error);
    }
    if (dataKey.length !== DATA_KEY_BYTES) {
      dataKey.fill(0);
      throw refusedCopy();
    }
    return dataKey;
  }
}

/**
 * Read once at start-up, so a wrong path or file stops the process instead of the first write. The
 * error names the variable, never the path, so it is thrown outside the `catch`: the original
 * error's message and `path` hold the value.
 */
export function loadEscrowSealer(file: string | null): EscrowSealer | null {
  if (file === null) return null;
  let code: string;
  try {
    return EscrowSealer.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof CryptoError) throw error;
    code = (error as NodeJS.ErrnoException).code ?? 'unknown';
  }
  throw new CryptoError(
    CRYPTO_ERROR_REASONS.escrowKeyInvalid,
    `CRYPTO_ESCROW_KEY_FILE: the escrow key file cannot be read (${code})`,
  );
}

/** For the key ceremony, on a machine without a network. */
export function generateEscrowKeys(): { sealerFile: string; secret: Buffer } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: ESCROW_MODULUS_BITS,
  });
  const tagKey = randomBytes(ESCROW_TAG_KEY_BYTES);
  const der = privateKey.export({ type: 'pkcs8', format: 'der' });
  const secret = Buffer.concat([tagKey, der]);
  der.fill(0);
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  return { sealerFile: `${pem}${TAG_LINE}${tagKey.toString('base64')}\n`, secret };
}
