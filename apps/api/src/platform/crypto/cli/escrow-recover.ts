import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { CRYPTO_ERROR_REASONS, CryptoError } from '../crypto.errors.js';
import { combineEscrowShares } from '../escrow-shares.js';
import { recoverFromEscrow } from '../escrow-recovery.js';
import { KEY_AUDIT_ACTIONS, recordKeyEvent } from '../key-events.js';
import { runKeyCli } from './key-cli.js';

const USAGE = 'escrow-recover <tenant-uuid> --into-store <cluster id> [--even-if-canary-opens]';

/**
 * `cat share-a share-b share-c | node dist/platform/crypto/cli/escrow-recover.js <tenant-uuid> ...`:
 * only when the key store and its backups are lost. The store in front of it is a new, provisioned
 * one, and `--into-store` is its Cluster ID as `bao status` shows it. Shares come on standard
 * input, never as arguments. The wrong shares change nothing (the canary is checked first). A key
 * that cannot be recovered is named and left, and the command then exits with a failure code.
 */
runKeyCli('keys-escrow-recover', USAGE, process.argv[2], async (cli) => {
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: {
      'into-store': { type: 'string' },
      'even-if-canary-opens': { type: 'boolean', default: false },
    },
  });
  const escrowKey = await combineEscrowShares((await text(process.stdin)).split('\n'));
  await cli.client.checkMasterKey();
  const storeId = await cli.client.clusterId();
  const record = (action: (typeof KEY_AUDIT_ACTIONS)[keyof typeof KEY_AUDIT_ACTIONS]) =>
    cli.inTenant((tx) => recordKeyEvent(cli.audit, tx, cli.tenantId, action));
  await record(KEY_AUDIT_ACTIONS.recoveryStarted);
  const found = await recoverFromEscrow(cli.holders, cli.keys, cli.canary, escrowKey, {
    storeId,
    confirmedStoreId: values['into-store'],
    evenIfCanaryOpens: values['even-if-canary-opens'],
  });
  const { recovered, alreadyOpen, lost, left } = found;
  if (left.length > 0) {
    cli.logger.error({ recovered, left: left.length, keyIds: left }, 'Keys were left behind');
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.keysLeftBehind,
      `${String(left.length)} keys could not be recovered; their ids are logged.`,
    );
  }
  await record(KEY_AUDIT_ACTIONS.recoveryFinished);
  cli.logger.info(
    { recovered, alreadyOpen, lost },
    'Person data keys recovered from escrow; the canary opens',
  );
});
