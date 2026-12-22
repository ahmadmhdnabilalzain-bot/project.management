import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateEscrowKeys } from '../../src/platform/crypto/escrow.js';

/**
 * A throwaway escrow key file, for tests that boot the application in a profile that needs one.
 * The private half is discarded, so nothing sealed under it can ever be opened.
 */
export function throwawayEscrowKeyFile(): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'pm-escrow-')), 'escrow.key');
  writeFileSync(file, generateEscrowKeys().sealerFile, { mode: 0o400 });
  return file;
}
