import { text } from 'node:stream/consumers';
import { combineEscrowShares } from '../escrow-shares.js';
import { recoverFromEscrow } from '../escrow-recovery.js';
import { KEY_AUDIT_ACTIONS, recordKeyEvent } from '../key-events.js';
import { runKeyCli } from './key-cli.js';

/**
 * `cat share-a share-b share-c | node dist/platform/crypto/cli/escrow-recover.js <tenant-uuid>`:
 * only when the key store and its backups are lost. The store in front of it is a new, provisioned
 * one. Shares come on standard input, never as arguments. All or nothing, and it checks the canary
 * before it commits.
 */
runKeyCli('keys-escrow-recover', 'escrow-recover <tenant-uuid>', process.argv[2], async (cli) => {
  const escrowKey = await combineEscrowShares((await text(process.stdin)).split('\n'));
  await cli.client.checkMasterKey();
  await cli.inTenant((tx) =>
    recordKeyEvent(cli.audit, tx, cli.tenantId, KEY_AUDIT_ACTIONS.recoveryStarted),
  );
  const recovered = await cli.inTenant(async (tx) => {
    const count = await recoverFromEscrow(tx, cli.keys, escrowKey);
    await cli.canary.check(tx);
    await recordKeyEvent(cli.audit, tx, cli.tenantId, KEY_AUDIT_ACTIONS.recoveryFinished);
    return count;
  });
  cli.logger.info({ recovered }, 'Person data keys recovered from escrow; the canary opens');
});
