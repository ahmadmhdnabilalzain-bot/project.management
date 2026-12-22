import { lostKeyInput, markKeyLost } from '../mark-key-lost.js';
import { runKeyCli } from './key-cli.js';

const USAGE = 'mark-key-lost <tenant-uuid> <key-uuid> "<reason>"';

/**
 * For a key that nothing can open: a damaged row, or a recovery that had no copy. The wrapped
 * bytes stay, so a copy found later still recovers it (README section 8).
 */
runKeyCli('keys-mark-lost', USAGE, process.argv[2], async (cli) => {
  const input = lostKeyInput.safeParse({ keyId: process.argv[3], reason: process.argv[4] });
  if (!input.success) throw new Error(`Usage: ${USAGE}`);
  if (!(await markKeyLost(cli.holders, cli.keys, cli.canary, cli.audit, input.data))) {
    throw new Error('No live, unmarked key has this id.');
  }
  cli.logger.info({ keyId: input.data.keyId }, 'Key marked lost');
});
