import { KEY_AUDIT_ACTIONS, recordKeyEvent } from '../key-events.js';
import { addEscrowCopies, rewrapPersonKeys } from '../rewrap-person-keys.js';
import { runKeyCli } from './key-cli.js';

/**
 * `node dist/platform/crypto/cli/rewrap-keys.js <tenant-uuid>` (in the repository:
 * `pnpm --filter @pm/api keys:rewrap <tenant-uuid>`), after rotating the master key in the key
 * store, or after a key ceremony: moves every person key to the latest master key and gives it a
 * copy for the current escrow key. Safe to run again.
 */
runKeyCli('keys-rewrap', 'keys:rewrap <tenant-uuid>', process.argv[2], async (cli) => {
  const latestVersion = await cli.client.checkMasterKey();
  const record = (action: (typeof KEY_AUDIT_ACTIONS)[keyof typeof KEY_AUDIT_ACTIONS]) =>
    cli.inTenant((tx) => recordKeyEvent(cli.audit, tx, cli.tenantId, action));
  await record(KEY_AUDIT_ACTIONS.rewrapStarted);
  const moved = await rewrapPersonKeys(cli.inTenant, cli.keys, latestVersion);
  const copied =
    cli.config.crypto.escrowKeyFile === null ? 0 : await addEscrowCopies(cli.inTenant, cli.keys);
  await record(KEY_AUDIT_ACTIONS.rewrapFinished);
  cli.logger.info(
    { moved, copied, latestVersion },
    'Person data keys are on the latest version and have their escrow copies',
  );
});
