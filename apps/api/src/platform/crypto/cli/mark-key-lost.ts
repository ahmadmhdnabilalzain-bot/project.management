import { CRYPTO_ERROR_REASONS, CryptoError } from '../crypto.errors.js';
import { lostKeyInput, markKeyLost } from '../mark-key-lost.js';
import { runKeyCli } from './key-cli.js';
import { UsageError } from './usage-error.js';

const USAGE =
  'mark-key-lost <tenant-uuid> <key-uuid> "<reason>" [--no-newer-snapshot] [--new-version]';
const VERSION_GONE = '--no-newer-snapshot';
const NEW_VERSION = '--new-version';

/**
 * For a key that nothing can open: a damaged row, or a recovery that had no copy. The wrapped
 * bytes stay, so a copy found later still recovers it (README section 8). `--new-version` also
 * gives the person a new current key; it works on a key that is already marked.
 */
runKeyCli('keys-mark-lost', USAGE, process.argv[2], async (cli) => {
  const [keyId, reason, ...flags] = process.argv.slice(3);
  const input = lostKeyInput.safeParse({
    keyId,
    reason,
    versionGone: flags.includes(VERSION_GONE),
    newVersion: flags.includes(NEW_VERSION),
  });
  const unknown = flags.some((flag) => flag !== VERSION_GONE && flag !== NEW_VERSION);
  if (!input.success || unknown) throw new UsageError(USAGE);
  if (!(await markKeyLost(cli.holders, cli.keys, cli.canary, cli.audit, input.data))) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.dataKeyNotFound,
      'No live key with this id is left to mark, or to replace.',
    );
  }
  const { newVersion } = input.data;
  cli.logger.info({ keyId: input.data.keyId, newVersion }, 'Key marked lost');
});
