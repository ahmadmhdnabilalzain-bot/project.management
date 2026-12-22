import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { EncryptedRefreshToken } from '../domain/session-record.js';

const IV_BYTES = 12;

/**
 * AES-256-GCM for the refresh token inside a session record (ADR-0011 D2). The
 * session hash is the additional authenticated data, so a ciphertext copied into
 * another session's record fails to decrypt.
 */
export function encryptRefreshToken(
  plaintext: string,
  dataKey: Buffer,
  kid: string,
  sessionHash: string,
): EncryptedRefreshToken {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  cipher.setAAD(Buffer.from(sessionHash, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    kid,
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    ct: ct.toString('base64url'),
  };
}

/** Throws when the key, the session hash or any byte differs from what was encrypted. */
export function decryptRefreshToken(
  encrypted: EncryptedRefreshToken,
  dataKey: Buffer,
  sessionHash: string,
): string {
  const decipher = createDecipheriv('aes-256-gcm', dataKey, Buffer.from(encrypted.iv, 'base64url'));
  decipher.setAAD(Buffer.from(sessionHash, 'utf8'));
  decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted.ct, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
