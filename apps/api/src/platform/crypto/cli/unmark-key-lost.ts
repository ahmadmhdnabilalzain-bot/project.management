import { z } from 'zod';
import { unmarkKeyLost } from '../mark-key-lost.js';
import { runKeyCli } from './key-cli.js';

const USAGE = 'unmark-key-lost <tenant-uuid> <key-uuid>';

/** For a key marked lost that opens after all, for example once its row was restored. */
runKeyCli('keys-unmark-lost', USAGE, process.argv[2], async (cli) => {
  const keyId = z.uuid().safeParse(process.argv[3]);
  if (!keyId.success) throw new Error(`Usage: ${USAGE}`);
  if (!(await unmarkKeyLost(cli.holders, cli.keys, cli.audit, keyId.data))) {
    throw new Error('No marked key has this id.');
  }
  cli.logger.info({ keyId: keyId.data }, 'Lost mark removed');
});
