import { text } from 'node:stream/consumers';
import { combineEscrowShares } from '../escrow-shares.js';
import { recoverFromEscrow } from '../escrow-recovery.js';
import { KEY_AUDIT_ACTIONS, recordKeyEvent } from '../key-events.js';
import { runKeyCli } from './key-cli.js';

/**
 * `cat share-a share-b share-c | node dist/platform/crypto/cli/escrow-recover.js <tenant-uuid>`:
 * only when the key store and its backups are lost. The store in front of it is a new, provisioned
 * one. Shares come on standard input, never as arguments. The wrong shares change nothing (the
 * canary is checked first). A key that cannot be recovered is named and left, and the command
 * then exits with a failure code.
 */
runKeyCli('keys-escrow-recover', 'escrow-recover <tenant-uuid>', process.argv[2], async (cli) => {
  const escrowKey = await combineEscrowShares((await text(process.stdin)).split('\n'));
  await cli.client.checkMasterKey();
  const record = (action: (typeof KEY_AUDIT_ACTIONS)[keyof typeof KEY_AUDIT_ACTIONS]) =>
    cli.inTenant((tx) => recordKeyEvent(cli.audit, tx, cli.tenantId, action));
  await record(KEY_AUDIT_ACTIONS.recoveryStarted);
  const { recovered, left } = await recoverFromEscrow(cli.holders, cli.keys, cli.canary, escrowKey);
  if (left.length > 0) {
    cli.logger.error({ recovered, left: left.length, keyIds: left }, 'Keys were left behind');
    throw new Error(`${String(left.length)} keys could not be recovered; their ids are logged.`);
  }
  await record(KEY_AUDIT_ACTIONS.recoveryFinished);
  cli.logger.info({ recovered }, 'Person data keys recovered from escrow; the canary opens');
});
