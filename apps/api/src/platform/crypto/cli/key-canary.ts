import { CANARY_HOLDER } from '../key-canary.js';
import { KEY_AUDIT_ACTIONS, recordKeyEvent } from '../key-events.js';
import { proveKeys } from '../prove-keys.js';
import { runKeyCli } from './key-cli.js';
import { UsageError } from './usage-error.js';

/**
 * `node dist/platform/crypto/cli/key-canary.js plant|check <tenant-uuid>`.
 * `plant` once, when the installation is set up. `check` after every restore and in every drill: it
 * fails when there is no canary or the keys do not open it, and it never writes one.
 */
const [, , verb, tenant] = process.argv;
const usage = 'key-canary plant|check <tenant-uuid>';

runKeyCli('key-canary', usage, tenant, async (cli) => {
  if (verb === 'plant') {
    const planted = await cli.holders.run(CANARY_HOLDER, async (tx) => {
      const added = await cli.canary.plant(tx, cli.tenantId);
      if (added) {
        await recordKeyEvent(cli.audit, tx, cli.tenantId, KEY_AUDIT_ACTIONS.canaryPlanted);
      }
      return added;
    });
    cli.logger.info({ planted }, 'The key canary is in place and opens');
    return;
  }
  if (verb !== 'check') {
    throw new UsageError(usage);
  }
  const { wrappingKeys, lost } = await proveKeys(cli.holders, cli.keys, cli.canary);
  cli.logger.info(
    { wrappingKeys, lost },
    'The key canary opens, and a key under every wrapping key',
  );
});
