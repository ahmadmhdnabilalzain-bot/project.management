import {
  constants,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  privateDecrypt,
  publicEncrypt,
} from 'node:crypto';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';

/**
 * The escrow copy of a data key (ADR-0019 D5.2): wrapped to a public key whose private half is
 * offline, split among custodians. It is what makes a lost key store a restore and not a loss.
 * RSA-OAEP with SHA-256 from Node's OpenSSL; the label binds a copy to the same tenant, person and
 * key id as the store's wrapping, so a copy moved to another row does not open.
 */
export const ESCROW_MODULUS_BITS = 4096;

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

const invalidKey = (cause?: unknown): CryptoError =>
  new CryptoError(
    CRYPTO_ERROR_REASONS.escrowKeyInvalid,
    `The escrow key must be an RSA key of ${String(ESCROW_MODULUS_BITS)} bits in PEM form.`,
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

export class EscrowPublicKey {
  private constructor(
    private readonly key: KeyObject,
    readonly id: string,
  ) {}

  static fromPem(pem: string): EscrowPublicKey {
    let key: KeyObject;
    // A private key would also parse as a public one, and must never be on a running server.
    if (pem.includes('PRIVATE KEY')) throw invalidKey();
    try {
      key = createPublicKey(pem);
    } catch (error) {
      throw invalidKey(error);
    }
    return new EscrowPublicKey(checked(key), fingerprint(key));
  }

  wrap(dataKey: Uint8Array, context: string): EscrowCopy {
    return {
      escrowKeyId: this.id,
      bytes: new Uint8Array(publicEncrypt({ key: this.key, ...oaep(context) }, dataKey)),
    };
  }
}

/** The private half, only ever rebuilt from the custodians' shares for a recovery or a drill. */
export class EscrowPrivateKey {
  private constructor(
    private readonly key: KeyObject,
    readonly id: string,
  ) {}

  static fromPkcs8(der: Uint8Array): EscrowPrivateKey {
    let key: KeyObject;
    try {
      key = createPrivateKey({ key: Buffer.from(der), format: 'der', type: 'pkcs8' });
    } catch (error) {
      throw invalidKey(error);
    }
    return new EscrowPrivateKey(checked(key), fingerprint(createPublicKey(key)));
  }

  unwrap(copy: EscrowCopy, context: string): Buffer {
    if (copy.escrowKeyId !== this.id) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.unknownWrappingKey,
        `This escrow copy was made for ${copy.escrowKeyId}, not for ${this.id}.`,
      );
    }
    try {
      return privateDecrypt({ key: this.key, ...oaep(context) }, copy.bytes);
    } catch (error) {
      throw new CryptoError(CRYPTO_ERROR_REASONS.unwrapFailed, 'The escrow copy does not open.', {
        cause: error,
      });
    }
  }
}

/** For the key ceremony, on a machine without a network. */
export function generateEscrowKeyPair(): { publicPem: string; privatePkcs8: Buffer } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: ESCROW_MODULUS_BITS,
  });
  return {
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privatePkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }),
  };
}
