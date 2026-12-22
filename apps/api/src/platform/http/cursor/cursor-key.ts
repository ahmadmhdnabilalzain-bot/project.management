import { hkdfSync, randomBytes } from 'node:crypto';

/** Changing the label retires every cursor already issued. */
const LABEL = 'pm.list-cursor.v1';

/**
 * The cursor signing key, derived from a key the API process already holds, so that an installation
 * has nothing more to set up. HKDF with a fixed label keeps the two uses apart: neither key tells
 * anything about the other. Without sign-in no request can reach a list, so such a process takes a
 * key that lives only as long as it does.
 */
export function deriveCursorKey(installationKey: string | null): Buffer {
  const material = installationKey ?? randomBytes(32);
  return Buffer.from(hkdfSync('sha256', material, '', LABEL, 32));
}
