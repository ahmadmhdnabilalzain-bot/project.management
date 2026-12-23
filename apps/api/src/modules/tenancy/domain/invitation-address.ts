import { createHmac, hkdfSync } from 'node:crypto';
import type { DataKey } from '../../../platform/crypto/person-key-material.js';

/** Keeps the hash key apart from every other use of the person's data key. */
const PURPOSE = 'pm.invitation.address.v1';
const HASH_KEY_BYTES = 32;

/** The one reading of an address, used by the side that invites and the side that accepts. */
export function normaliseAddress(address: string): string {
  return address.trim().normalize('NFC').toLowerCase();
}

/**
 * The keyed hash of an invited address, as stored: no address is kept. The key comes from the
 * invited person's own data key, so it needs no key of its own and ends when that key is destroyed.
 */
export function hashInvitationAddress(dataKey: DataKey, address: string): string {
  const hashKey = new Uint8Array(
    hkdfSync('sha256', dataKey.keyMaterial, new Uint8Array(0), PURPOSE, HASH_KEY_BYTES),
  );
  try {
    return createHmac('sha256', hashKey).update(normaliseAddress(address), 'utf8').digest('hex');
  } finally {
    hashKey.fill(0);
  }
}
