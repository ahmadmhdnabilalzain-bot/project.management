import { CRYPTO_ERROR_REASONS, CryptoError } from '../crypto.errors.js';
import { lostKeyInput, markKeyLost } from '../mark-key-lost.js';
import { runKeyCli } from './key-cli.js';
import { UsageError } from './usage-error.js';

const USAGE = 'mark-key-lost <tenant-uuid> <key-uuid> "<reason>" [--no-newer-snapshot]';
const VERSION_GONE = '--no-newer-snapshot';

/**
 * For a key that nothing can open: a damaged row, or a recovery that had no copy. The wrapped
 * bytes stay, so a copy found later still recovers it (README section 8).
 */
runKeyCli('keys-mark-lost', USAGE, process.argv[2], async (cli) => {
  const [keyId, reason, flag] = process.argv.slice(3);
  const versionGone = flag === VERSION_GONE;
  const input = lostKeyInput.safeParse({ keyId, reason, versionGone });
  if (!input.success || (flag !== undefined && !versionGone)) throw new UsageError(USAGE);
  if (!(await markKeyLost(cli.holders, cli.keys, cli.canary, cli.audit, input.data))) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.dataKeyNotFound,
      'No live, unmarked key has this id.',
    );
  }
  cli.logger.info({ keyId: input.data.keyId }, 'Key marked lost');
});
