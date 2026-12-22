import { z } from 'zod';
import { CRYPTO_ERROR_REASONS, CryptoError } from '../crypto.errors.js';
import { unmarkKeyLost } from '../mark-key-lost.js';
import { runKeyCli } from './key-cli.js';
import { UsageError } from './usage-error.js';

const USAGE = 'unmark-key-lost <tenant-uuid> <key-uuid>';

/** For a key marked lost that opens after all, for example once its row was restored. */
runKeyCli('keys-unmark-lost', USAGE, process.argv[2], async (cli) => {
  const keyId = z.uuid().safeParse(process.argv[3]);
  if (!keyId.success) throw new UsageError(USAGE);
  if (!(await unmarkKeyLost(cli.holders, cli.keys, cli.audit, keyId.data))) {
    throw new CryptoError(CRYPTO_ERROR_REASONS.dataKeyNotFound, 'No marked key has this id.');
  }
  cli.logger.info({ keyId: keyId.data }, 'Lost mark removed');
});
