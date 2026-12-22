import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { readInstallationFromProcess } from '../../config/client-folder-config.js';
import { createProcessLogger } from '../../processes/process-runtime.js';
import { logFailure } from '../audit/cli/log-failure.js';
import { loadKeyGuardConfig } from './config.js';
import { KeyGuard } from './guard.js';
import { smtpAlerter } from './mailer.js';
import { SnapshotDirectory } from './snapshots.js';
import { HttpGuardedStore } from './store-api.js';

/**
 * `node dist/platform/key-custody/main.js`: takes the key store's scheduled backup and tells the
 * share holders when the store is sealed or the backup is late. `main.js test-alert` sends one
 * message and exits, to prove the mail path at installation. It writes `heartbeat` in the backup
 * directory after every round, for the health check.
 */
/** The background processes' logger: it removes registered values from every line. */
const installation = readInstallationFromProcess();
const logger = createProcessLogger({ logLevel: 'info', ...installation }, 'key-guard');

async function main(): Promise<void> {
  const config = loadKeyGuardConfig(process.env);
  const alerter = smtpAlerter(config.smtp, config.alerts.recipients, installation.client);
  if (process.argv[2] === 'test-alert') {
    await alerter.send('Test: key store alerts', 'Alerts about the key store reach this address.');
    logger.info('Test alert sent');
    return;
  }
  const guard = new KeyGuard(
    new HttpGuardedStore(config.store),
    new SnapshotDirectory(config.backup.directory),
    alerter,
    logger,
    { ...config.backup, repeatMinutes: config.alerts.repeatMinutes },
  );
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      stop.abort();
    });
  }
  logger.info({ checkSeconds: config.checkSeconds }, 'Key guard started');
  while (!stop.signal.aborted) {
    await guard.check();
    await writeFile(path.join(config.backup.directory, 'heartbeat'), new Date().toISOString());
    await pause(config.checkSeconds * 1000, undefined, { signal: stop.signal }).catch(
      (error: unknown) => {
        if (!stop.signal.aborted) throw error;
      },
    );
  }
}

main().catch((error: unknown) => {
  logFailure(logger, error, 'Key guard stopped');
  process.exitCode = 2;
});
