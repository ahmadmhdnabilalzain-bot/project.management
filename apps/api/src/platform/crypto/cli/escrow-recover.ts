import { text } from 'node:stream/consumers';
import { combineEscrowShares } from '../escrow-shares.js';
import { recoverFromEscrow } from '../escrow-recovery.js';
import { KEY_AUDIT_ACTIONS, recordKeyEvent } from '../key-events.js';
import { runKeyCli } from './key-cli.js';

const FORCE = '--even-if-canary-opens';
const USAGE = `escrow-recover <tenant-uuid> [${FORCE}]`;

/**
 * `cat share-a share-b share-c | node dist/platform/crypto/cli/escrow-recover.js <tenant-uuid>`:
 * only when the key store and its backups are lost. The store in front of it is a new, provisioned
 * one. Shares come on standard input, never as arguments. The wrong shares change nothing (the
 * canary is checked first). A key that cannot be recovered is named and left, and the command
 * then exits with a failure code.
 */
runKeyCli('keys-escrow-recover', USAGE, process.argv[2], async (cli) => {
  const flag = process.argv[3];
  if (flag !== undefined && flag !== FORCE) throw new Error(`Usage: ${USAGE}`);
  const escrowKey = await combineEscrowShares((await text(process.stdin)).split('\n'));
  await cli.client.checkMasterKey();
  const record = (action: (typeof KEY_AUDIT_ACTIONS)[keyof typeof KEY_AUDIT_ACTIONS]) =>
    cli.inTenant((tx) => recordKeyEvent(cli.audit, tx, cli.tenantId, action));
  await record(KEY_AUDIT_ACTIONS.recoveryStarted);
  const found = await recoverFromEscrow(cli.holders, cli.keys, cli.canary, escrowKey, {
    evenIfCanaryOpens: flag === FORCE,
  });
  const { recovered, alreadyOpen, lost, left } = found;
  // A restored database still holds what was erased after its backup, and nothing in it says so.
  cli.logger.warn(
    'Before the API starts, apply again every erasure made after this database backup (ADR-0019 D7 step 5).',
  );
  if (left.length > 0) {
    cli.logger.error({ recovered, left: left.length, keyIds: left }, 'Keys were left behind');
    throw new Error(`${String(left.length)} keys could not be recovered; their ids are logged.`);
  }
  await record(KEY_AUDIT_ACTIONS.recoveryFinished);
  cli.logger.info(
    { recovered, alreadyOpen, lost },
    'Person data keys recovered from escrow; the canary opens',
  );
});
