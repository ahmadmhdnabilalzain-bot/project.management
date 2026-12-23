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
  const { marked, newKeyId } = await markKeyLost(
    cli.holders,
    cli.keys,
    cli.canary,
    cli.audit,
    input.data,
    cli.proof,
  );
  if (!marked && newKeyId === null) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.dataKeyNotFound,
      'No live key with this id is left to mark, or to replace.',
    );
  }
  const fields = { keyId: input.data.keyId, newVersion: newKeyId !== null };
  cli.logger.info(
    newKeyId === null ? fields : { ...fields, newKeyId },
    marked ? 'Key marked lost' : 'Lost key replaced',
  );
  if (input.data.newVersion && newKeyId === null) {
    cli.logger.warn(
      { keyId: input.data.keyId },
      'No new key version made: this key is not the current one of its person',
    );
  }
});
