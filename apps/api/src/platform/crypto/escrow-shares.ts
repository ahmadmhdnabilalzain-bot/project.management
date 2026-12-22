import { combine, split } from 'shamir-secret-sharing';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { EscrowPrivateKey } from './escrow.js';

/**
 * The custody of the escrow private key (ADR-0019 D5.2): five shares, any three rebuild it, fewer
 * say nothing about it. Splitting is `shamir-secret-sharing` (audited, no dependencies).
 */
export const ESCROW_SHARES = 5;
export const ESCROW_THRESHOLD = 3;
const PREFIX = 'pm-escrow-share-v1:';

export async function splitEscrowKey(secret: Uint8Array): Promise<string[]> {
  const shares = await split(new Uint8Array(secret), ESCROW_SHARES, ESCROW_THRESHOLD);
  return shares.map((share) => PREFIX + Buffer.from(share).toString('base64'));
}

export async function combineEscrowShares(lines: readonly string[]): Promise<EscrowPrivateKey> {
  const shares = [...new Set(lines.map((line) => line.trim()).filter((line) => line !== ''))];
  const refuse = (message: string, cause?: unknown) =>
    new CryptoError(CRYPTO_ERROR_REASONS.escrowKeyInvalid, message, { cause });
  if (shares.length < ESCROW_THRESHOLD || shares.some((share) => !share.startsWith(PREFIX))) {
    throw refuse(
      `Give at least ${String(ESCROW_THRESHOLD)} different escrow shares, one per line.`,
    );
  }
  let secret: Uint8Array;
  try {
    secret = await combine(
      shares.map((share) => new Uint8Array(Buffer.from(share.slice(PREFIX.length), 'base64'))),
    );
  } catch (error) {
    throw refuse('The shares do not combine.', error);
  }
  try {
    // Wrong or mixed shares combine into noise, which is not a key.
    return EscrowPrivateKey.fromSecret(secret);
  } finally {
    secret.fill(0);
  }
}
