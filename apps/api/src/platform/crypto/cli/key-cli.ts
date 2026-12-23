import { pino, type Logger } from 'pino';
import { z } from 'zod';
import { type AppConfig, loadConfigFromProcess } from '../../../config/index.js';
import { logFailure } from '../../audit/cli/log-failure.js';
import { AuditWriter } from '../../audit/audit-writer.js';
import { createPool } from '../../database/create-pool.js';
import { Database } from '../../database/database.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { ColumnEncryption } from '../column-encryption.js';
import { loadEscrowSealer } from '../escrow.js';
import { DrizzleKeyCanaryStore, KeyCanary } from '../key-canary.js';
import { keyHolders, type KeyHolders } from '../key-holders.js';
import type { KeyProof } from '../key-proof.js';
import { createKeyPort } from '../key-port.factory.js';
import { createKeyProof } from '../key-services.js';
import { createKeyStore } from '../key-store/key-store.js';
import type { TransitClient } from '../key-store/transit-client.js';
import { DrizzlePersonDataKeyStore } from '../person-data-key-store.js';
import { PersonKeyUpkeep } from '../person-key-upkeep.js';
import { UsageError } from './usage-error.js';

/** What every key command needs: the runtime role, the key store and one tenant. */
export interface KeyCli {
  readonly logger: Logger;
  readonly config: AppConfig;
  readonly tenantId: string;
  readonly client: TransitClient;
  readonly keys: PersonKeyUpkeep;
  readonly canary: KeyCanary;
  /** The API's proof of the key store, for a command that makes a person key. */
  readonly proof: KeyProof;
  readonly audit: AuditWriter;
  readonly inTenant: <Result>(run: (tx: TenantTransaction) => Promise<Result>) => Promise<Result>;
  /** Person keys are visible only in their holder's scope. */
  readonly holders: KeyHolders;
}

const EXIT_ERROR = 2;

/** Runs one key command. Exit code 0: it did what it says. 2: it did not, and the log says why. */
export function runKeyCli(
  name: string,
  usage: string,
  tenantArgument: string | undefined,
  command: (cli: KeyCli) => Promise<void>,
): void {
  const logger = pino({ messageKey: 'message', base: { service: name } });
  const run = async (): Promise<void> => {
    const tenant = z.uuid().safeParse(tenantArgument);
    if (!tenant.success) {
      throw new UsageError(usage);
    }
    const config = loadConfigFromProcess();
    const client = createKeyStore(config.keyStore).personData;
    if (config.crypto.provider !== 'transit' || client === null) {
      throw new Error(`${name} needs CRYPTO_KEY_PROVIDER=transit`);
    }
    const database = new Database(
      createPool(config.database, (error) => {
        logFailure(logger, error, 'Idle database client error');
      }),
      config.database.statementTimeoutMs,
    );
    try {
      const keyPort = createKeyPort(config, { sessions: null, personData: client });
      const keys = new PersonKeyUpkeep(keyPort, new DrizzlePersonDataKeyStore(), logger, {
        escrow: loadEscrowSealer(config.crypto.escrowKeyFile),
      });
      await command({
        logger,
        config,
        tenantId: tenant.data,
        client,
        keys,
        canary: new KeyCanary(new ColumnEncryption(keys, logger), new DrizzleKeyCanaryStore()),
        proof: createKeyProof(config, database, keyPort, logger),
        audit: new AuditWriter(),
        inTenant: (work) => database.withTenant(tenant.data, work),
        holders: keyHolders(database, tenant.data),
      });
    } finally {
      await database.onApplicationShutdown();
    }
  };
  run().catch((error: unknown) => {
    if (error instanceof UsageError) logger.error({ usage: error.usage }, 'Wrong arguments');
    logFailure(logger, error, `${name} could not finish`);
    process.exitCode = EXIT_ERROR;
  });
}
